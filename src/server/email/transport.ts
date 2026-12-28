/**
 * 027 — Contrato público del conector de correo. El dominio (importación de
 * leads, prueba de envío) solo conoce `EmailTransport`; la implementación
 * real es SMTP (`smtp.ts`) y la de pruebas un outbox en memoria (`mock.ts`).
 */

export type EmailAddress = { name?: string | null; email: string };

export type EmailMessage = {
  from: EmailAddress;
  to: string;
  replyTo?: string | null;
  subject: string;
  text: string;
  html: string;
  /** Cabeceras extra (`List-Unsubscribe`, `List-Unsubscribe-Post`). */
  headers?: Record<string, string>;
};

export interface EmailTransport {
  send(message: EmailMessage): Promise<{ messageId: string }>;
}

/**
 * Fallo de envío. `message` es apto para mostrar y guardar: jamás lleva la
 * contraseña ni la respuesta cruda del servidor (que puede traer el usuario).
 */
export class EmailSendError extends Error {
  code: "auth" | "connection" | "rejected" | "config" | "unknown";
  /** true = tiene sentido reintentar más tarde (red, servidor caído). */
  retryable: boolean;

  constructor(code: EmailSendError["code"], message: string, retryable: boolean) {
    super(message);
    this.name = "EmailSendError";
    this.code = code;
    this.retryable = retryable;
  }
}
