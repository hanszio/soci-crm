import nodemailer from "nodemailer";
import { EmailSendError, type EmailMessage, type EmailTransport } from "@/server/email/transport";

/**
 * 027 — Transporte SMTP (nodemailer). Sirve para el correo corporativo de la
 * agencia (Google Workspace, Microsoft 365, el hosting) o para un servicio de
 * envío que ofrezca SMTP: no se depende de ningún proveedor concreto.
 */

export type SmtpConfig = {
  host: string;
  port: number;
  /** TLS desde el inicio (465). En 587/25 queda false y se sube con STARTTLS. */
  secure: boolean;
  username: string;
  password: string;
};

/** Tiempos cortos: un SMTP caído no debe retener el barrido de envíos. */
const TIMEOUTS = { connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 30_000 };

export function createSmtpTransport(config: SmtpConfig): EmailTransport {
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.username, pass: config.password },
    ...TIMEOUTS,
  });
  return {
    async send(message: EmailMessage) {
      try {
        const info = await transporter.sendMail({
          from: message.from.name
            ? { name: message.from.name, address: message.from.email }
            : message.from.email,
          to: message.to,
          replyTo: message.replyTo ?? undefined,
          subject: message.subject,
          text: message.text,
          html: message.html,
          headers: message.headers,
        });
        return { messageId: String(info.messageId ?? "") };
      } catch (err) {
        throw toSendError(err);
      }
    },
  };
}

/**
 * Error de nodemailer → `EmailSendError` con un mensaje propio. No se copia
 * `err.message` ni `err.response`: pueden incluir el usuario o datos del
 * servidor, y este texto se guarda en la fila y se muestra en pantalla.
 */
export function toSendError(err: unknown): EmailSendError {
  const e = (err ?? {}) as { code?: unknown; responseCode?: unknown };
  const code = typeof e.code === "string" ? e.code : "";
  const responseCode = typeof e.responseCode === "number" ? e.responseCode : null;
  if (code === "EAUTH") {
    return new EmailSendError("auth", "El servidor de correo rechazó el usuario o la contraseña", false);
  }
  if (["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ECONNREFUSED", "ECONNRESET"].includes(code)) {
    return new EmailSendError("connection", "No se pudo conectar con el servidor de correo", true);
  }
  if (code === "EENVELOPE" || (responseCode !== null && responseCode >= 500)) {
    return new EmailSendError("rejected", `El servidor de correo rechazó el envío${responseCode ? ` (${responseCode})` : ""}`, false);
  }
  if (responseCode !== null && responseCode >= 400) {
    return new EmailSendError("connection", `El servidor de correo pidió reintentar más tarde (${responseCode})`, true);
  }
  return new EmailSendError("unknown", "Falló el envío del correo", true);
}
