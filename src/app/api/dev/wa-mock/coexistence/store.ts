/**
 * 026 — Registro en memoria de las llamadas a `smb_app_data` que recibió el
 * wa-mock (solo dev/test). Vive en globalThis por la recarga de módulos de
 * Next, igual que `wa-mock-state`.
 */

export type SmbAppDataCall = {
  phoneNumberId: string;
  syncType: string;
  requestId: string;
  at: string;
};

const g = globalThis as unknown as { __smbAppDataCalls?: SmbAppDataCall[] };

export function smbAppDataCalls(): SmbAppDataCall[] {
  if (!g.__smbAppDataCalls) g.__smbAppDataCalls = [];
  return g.__smbAppDataCalls;
}

export function resetSmbAppDataCalls(): void {
  g.__smbAppDataCalls = [];
}
