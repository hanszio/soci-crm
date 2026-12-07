# Coexistencia: el número sigue en la app WhatsApp Business y además en Soci

## Requisitos

- La plataforma es **Tech Provider** (o Solution Partner) de Meta. Sin esa condición el alta no funciona con clientes reales.
- La app de Meta suscrita a los campos de webhook `messages`, `account_update`, `history`, `smb_app_state_sync` y `smb_message_echoes`.
- Una configuración de *Facebook Login for Business* de tipo *WhatsApp Embedded Signup*, y el dominio de la instancia permitido para el SDK de JavaScript (con https).
- El negocio usa la app **WhatsApp Business 2.24.17 o superior**.

## Encenderlo (una vez por instancia)

Variables: `WA_EMBEDDED_SIGNUP=on`, `META_APP_ID`, `META_ES_CONFIG_ID` y `META_APP_SECRET`. Si falta cualquiera, el botón no aparece y `/api/settings/whatsapp/embedded` responde 404. Definir `META_APP_SECRET` activa además la validación de firma del webhook.

## Pasos para el cliente

1. En Soci: Ajustes → WhatsApp, elegir la marca y pulsar **Conectar un número que ya uso en WhatsApp Business**.
2. En la ventana de Meta, iniciar sesión, elegir el negocio y escribir el número.
3. En el teléfono, abrir el mensaje de la cuenta oficial de Facebook Business, pulsar conectar con la plataforma, decidir si comparte el historial y confirmar con el código.
4. Terminar en el navegador. La marca queda conectada.

El código que entrega Meta vence en pocos minutos: si el alta falla en ese punto, se repite desde el paso 1.

## Qué hace Soci tras el alta

1. Canjea el código por el token del negocio (en el servidor) y lo guarda cifrado.
2. Suscribe la app a la cuenta de WhatsApp. **No** llama a `/register`.
3. Pide una vez los contactos y una vez el historial. Meta solo lo permite durante las 24 horas siguientes al alta.
4. Importa lo que llega sin disparar al agente, sin abrir la ventana de 24 h ni crear leads. Lo que el negocio escriba desde la app aparece en la conversación.

## Límites

- No hay grupos, listas de difusión ni llamadas por la API. En la app, las listas de difusión quedan de solo lectura.
- Si la app del teléfono no se abre en unos **14 días**, Meta desconecta el número y Soci lo marca para reconectar.
- Máximo **20 mensajes por segundo**.
- Los mensajes enviados desde la app son gratis; los enviados por la API tienen el costo de la Cloud API.
- Al dar de alta se desvinculan los dispositivos asociados; hay que volver a vincularlos.

## Cómo desconectar

En el teléfono: WhatsApp Business → Ajustes → Cuenta → Plataforma de WhatsApp Business → desconectar. Soci recibe el aviso (`account_update`) y pausa los envíos de esa marca.
