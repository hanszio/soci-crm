import type { Metadata } from "next";
import { ContactEmail, H2, IdentityBlock, LegalShell, ReviewNote, UL } from "@/components/legal/legal-shell";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: `Política de privacidad — ${LEGAL.brandName}`,
  description: `Cómo ${LEGAL.brandName}, de ${LEGAL.providerName}, trata los datos personales de los negocios usuarios y de sus clientes en WhatsApp.`,
};

export default function PrivacyPage() {
  return (
    <LegalShell
      title="Política de privacidad"
      intro={`Esta política explica cómo ${LEGAL.brandName}, un CRM de WhatsApp con agente de IA, trata los datos personales conforme a la Ley N.º 29733, Ley de Protección de Datos Personales del Perú, y su reglamento.`}
    >
      <ReviewNote />

      <H2>1. Responsable del tratamiento</H2>
      <p>
        {LEGAL.brandName} es ofrecido por {LEGAL.providerName}. Datos del titular del servicio:
      </p>
      <IdentityBlock />
      <p>
        Contacto para temas de privacidad: <ContactEmail />.
      </p>
      <p>
        Cada negocio que usa {LEGAL.brandName} (el «Negocio cliente») decide para qué usa los
        datos de sus propios clientes finales; respecto de esos datos, {LEGAL.providerName} actúa
        como encargado del tratamiento por cuenta del Negocio cliente. Respecto de los datos de
        cuenta de los usuarios del Negocio cliente, {LEGAL.providerName} es el responsable.
      </p>

      <H2>2. Datos que tratamos</H2>
      <UL>
        <li>
          <strong>Datos de cuenta de los usuarios del Negocio cliente:</strong> nombre, correo
          electrónico, rol y credenciales de acceso (la contraseña se guarda con hash, nunca en
          texto plano).
        </li>
        <li>
          <strong>Datos de conversaciones de WhatsApp:</strong> mensajes, nombres de contacto,
          números de teléfono y archivos multimedia (imágenes, audios, documentos) intercambiados
          entre el Negocio cliente y sus clientes finales a través de su número de WhatsApp
          Business.
        </li>
        <li>
          <strong>Datos técnicos de la integración con Meta:</strong> identificadores de activos de
          Meta (cuenta de WhatsApp Business, número) y tokens de acceso, almacenados cifrados.
        </li>
        <li>
          <strong>Registros de uso:</strong> eventos operativos y de seguridad (inicios de sesión,
          errores, estado de entrega de mensajes) necesarios para operar y proteger el servicio.
        </li>
      </UL>

      <H2>3. Finalidades</H2>
      <UL>
        <li>Operar el CRM: recibir, almacenar y mostrar las conversaciones en la bandeja de entrada.</li>
        <li>
          Responder mediante el agente de IA del Negocio cliente, cuando este lo activa.
        </li>
        <li>Autenticar usuarios, aplicar permisos por rol y mantener la seguridad del servicio.</li>
        <li>Atender solicitudes de soporte y derechos de los titulares.</li>
      </UL>

      <H2>4. Base legal</H2>
      <p>
        Tratamos los datos de cuenta para ejecutar el contrato de servicio con el Negocio cliente.
        Los datos de los clientes finales se tratan por encargo del Negocio cliente, que es quien
        debe contar con el consentimiento u otra base legal válida para comunicarse con ellos por
        WhatsApp. Los registros de seguridad se tratan por interés legítimo en proteger el
        servicio. Cuando la ley peruana exige consentimiento, este debe ser libre, previo,
        expreso, informado e inequívoco.
      </p>

      <H2>5. Uso de los datos provenientes de la Plataforma de Meta</H2>
      <p>
        Los datos obtenidos de la plataforma de Meta (WhatsApp Business Platform / Cloud API) se
        usan únicamente para prestar el servicio al Negocio cliente que los originó. No los
        vendemos, no los usamos para publicidad ni para elaborar perfiles con fines comerciales
        propios, y no los compartimos con otros negocios ni con intermediarios de datos.
      </p>

      <H2>6. Encargados y terceros</H2>
      <UL>
        <li>
          <strong>Meta Platforms (WhatsApp Cloud API):</strong> transporte de mensajes de WhatsApp
          y autorización de la conexión (Embedded Signup). Se rige por sus propios términos y
          política de privacidad.
        </li>
        <li>
          <strong>Proveedor de modelos de lenguaje (API compatible con OpenRouter):</strong> solo si
          el Negocio cliente activa el agente de IA; recibe el texto de la conversación necesario
          para generar la respuesta.
        </li>
        <li>
          <strong>Hosting en un servidor privado virtual (VPS):</strong> aloja la aplicación y la
          base de datos.
        </li>
      </UL>
      <p>No vendemos datos personales a terceros.</p>

      <H2>7. Conservación y eliminación</H2>
      <p>
        Conservamos los datos mientras la cuenta del Negocio cliente esté activa y el tiempo
        necesario para cumplir obligaciones legales. Al cancelar la cuenta o ante una solicitud
        válida de eliminación, borramos los datos en un plazo máximo de 30 días, salvo los que la
        ley obligue a conservar. Las instrucciones están en{" "}
        <a className="text-accent-text underline underline-offset-4" href="/legal/data-deletion">
          Eliminación de datos
        </a>
        .
      </p>

      <H2>8. Seguridad</H2>
      <UL>
        <li>Los secretos (tokens de acceso de Meta, claves de terceros) se almacenan cifrados en reposo.</li>
        <li>El acceso a la información está limitado por rol y aislado por cada empresa.</li>
        <li>Las comunicaciones con el servicio viajan cifradas mediante HTTPS.</li>
      </UL>
      <p>
        Ningún sistema es infalible; si ocurre un incidente que afecte datos personales,
        notificaremos al Negocio cliente afectado y actuaremos según la normativa aplicable.
      </p>

      <H2>9. Derechos de los titulares (Ley N.º 29733)</H2>
      <p>
        Toda persona puede ejercer sus derechos de acceso, rectificación, cancelación y oposición
        escribiendo a <ContactEmail />, indicando su nombre, el medio por el que interactuó (por
        ejemplo, su número de WhatsApp) y el derecho que desea ejercer. Responderemos dentro de
        los plazos legales. Si su solicitud se refiere a datos de una conversación con un Negocio
        cliente específico, podremos derivarla a ese negocio como responsable. También puede
        acudir a la Autoridad Nacional de Protección de Datos Personales del Perú.
      </p>

      <H2>10. Transferencias internacionales</H2>
      <p>
        Los proveedores indicados (Meta, el proveedor de modelos de lenguaje y el hosting) pueden
        procesar datos fuera del Perú. Cuando ello ocurra, procuramos que el destinatario ofrezca
        un nivel de protección adecuado conforme a la Ley N.º 29733.
      </p>

      <H2>11. Cambios a esta política</H2>
      <p>
        Podemos actualizar esta política; publicaremos la versión vigente en esta página con su
        fecha de actualización. Los cambios sustanciales se comunicarán a los Negocios clientes.
      </p>

      <H2>12. Contacto</H2>
      <p>
        {LEGAL.providerName}, {LEGAL.city}. Correo: <ContactEmail />.
      </p>
    </LegalShell>
  );
}
