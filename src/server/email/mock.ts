import { EmailSendError, type EmailMessage, type EmailTransport } from "@/server/email/transport";

/**
 * 027 — Transporte de pruebas: guarda los correos en memoria (lo lee
 * `GET /api/dev/email-mock`) en vez de enviarlos. Con `failing` simula un
 * SMTP caído para el camino infeliz del self-test. Solo se usa con
 * `EMAIL_MOCK` y el entorno de pruebas habilitado (`emailMockEnabled`).
 */

export type MockMail = EmailMessage & { id: string; at: string; brandId: string | null };

type MockState = { outbox: MockMail[]; failing: boolean; seq: number };
const g = globalThis as unknown as { __emailMock?: MockState };

function state(): MockState {
  if (!g.__emailMock) g.__emailMock = { outbox: [], failing: false, seq: 0 };
  return g.__emailMock;
}

export function createMockTransport(brandId: string | null = null): EmailTransport {
  return {
    async send(message) {
      const s = state();
      if (s.failing) {
        throw new EmailSendError("connection", "No se pudo conectar con el servidor de correo (simulado)", true);
      }
      s.seq += 1;
      const id = `mock-${s.seq}`;
      s.outbox.push({ ...message, id, at: new Date().toISOString(), brandId });
      return { messageId: id };
    },
  };
}

export function mockOutbox(): MockMail[] {
  return [...state().outbox];
}

export function mockFailing(): boolean {
  return state().failing;
}

export function setMockFailing(failing: boolean): void {
  state().failing = failing;
}

export function clearMockOutbox(): void {
  const s = state();
  s.outbox = [];
  s.failing = false;
}
