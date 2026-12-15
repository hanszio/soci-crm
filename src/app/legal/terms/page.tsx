import type { Metadata } from "next";
import { ContactEmail, H2, IdentityBlock, LegalShell, ReviewNote, UL } from "@/components/legal/legal-shell";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: `Términos del servicio — ${LEGAL.brandName}`,
  description: `Condiciones de uso de ${LEGAL.brandName}, CRM de WhatsApp con agente de IA de ${LEGAL.providerName}.`,
};

export default function TermsPage() {
  return (
    <LegalShell
      title="Términos del servicio"
      intro={`Al crear una cuenta o usar ${LEGAL.brandName} aceptas estos términos. Si no estás de acuerdo, no uses el servicio.`}
    >
      <ReviewNote />

      <H2>1. Quiénes somos</H2>
      <IdentityBlock />

      <H2>2. Descripción del servicio</H2>
      <p>
        {LEGAL.brandName} es un CRM para WhatsApp con agente de IA: permite a un negocio conectar su
        propio número de WhatsApp Business (mediante Meta Embedded Signup y la Cloud API), ver sus
        conversaciones en una bandeja de entrada, gestionar contactos y, si lo activa, responder con
        un agente de inteligencia artificial.
      </p>

      <H2>3. Cuentas</H2>
      <UL>
        <li>Debes proporcionar información veraz y mantener segura tu contraseña.</li>
        <li>Eres responsable de la actividad de los usuarios que invites a tu cuenta y de sus permisos.</li>
        <li>Debes tener capacidad legal y autoridad para obligar al negocio que representas.</li>
      </UL>

      <H2>4. Responsabilidad sobre tu contenido y tus comunicaciones</H2>
      <p>
        El negocio cliente es el único responsable del contenido que envía por WhatsApp, de contar
        con una base legal válida (incluido el consentimiento cuando corresponda) para contactar a
        sus clientes, y de cumplir las políticas de Meta aplicables, incluidas la Política de
        Mensajería de WhatsApp Business y la Política de Comercio de WhatsApp. {LEGAL.brandName} no
        revisa previamente los mensajes. Las respuestas del agente de IA pueden contener errores;
        el negocio debe supervisarlas.
      </p>

      <H2>5. Costos de mensajería de Meta</H2>
      <p>
        Los cargos por conversaciones y mensajes de WhatsApp los factura Meta directamente al
        negocio, en su propia cuenta de WhatsApp Business. {LEGAL.brandName} no los cobra ni se
        responsabiliza por ellos.
      </p>

      <H2>6. Uso aceptable</H2>
      <p>Queda prohibido usar el servicio para:</p>
      <UL>
        <li>enviar spam, mensajes masivos no solicitados o contenido engañoso o fraudulento;</li>
        <li>contenido ilegal, que infrinja derechos de terceros o que viole las políticas de Meta;</li>
        <li>intentar vulnerar la seguridad del servicio, acceder a datos de otras cuentas o abusar de su capacidad;</li>
        <li>revender o sublicenciar el acceso sin autorización escrita.</li>
      </UL>

      <H2>7. Datos personales</H2>
      <p>
        El tratamiento de datos personales se describe en la{" "}
        <a className="text-accent-text underline underline-offset-4" href="/legal/privacy">
          Política de privacidad
        </a>
        . El negocio cliente es responsable de informar a sus propios clientes sobre el tratamiento
        de sus datos.
      </p>

      <H2>8. Disponibilidad</H2>
      <p>
        Buscamos mantener el servicio disponible, pero no garantizamos que sea ininterrumpido o
        libre de errores. Puede haber mantenimiento, fallas propias o de terceros (por ejemplo,
        Meta o el proveedor de modelos de lenguaje).
      </p>

      <H2>9. Limitación de responsabilidad</H2>
      <p>
        En la medida permitida por la ley, {LEGAL.providerName} no responde por daños indirectos,
        lucro cesante, pérdida de clientes o de datos derivados del uso del servicio, ni por
        suspensiones o restricciones impuestas por Meta a tu cuenta. Nuestra responsabilidad total
        se limita al monto pagado por el servicio en los tres meses anteriores al hecho que originó
        el reclamo.
      </p>

      <H2>10. Suspensión y terminación</H2>
      <p>
        Puedes dejar de usar el servicio y solicitar la eliminación de tu cuenta en cualquier
        momento. Podemos suspender o terminar el acceso si incumples estos términos o las políticas
        de Meta. Tras la terminación, los datos se eliminan según la Política de privacidad y la
        página de eliminación de datos.
      </p>

      <H2>11. Cambios</H2>
      <p>
        Podemos modificar estos términos; la versión vigente estará en esta página con su fecha de
        actualización. El uso continuado implica aceptación.
      </p>

      <H2>12. Ley aplicable y jurisdicción</H2>
      <p>
        Estos términos se rigen por las leyes de la República del Perú. Para cualquier controversia,
        las partes se someten a los jueces y tribunales de la ciudad de Cusco, Perú.
      </p>

      <H2>13. Contacto</H2>
      <p>
        {LEGAL.providerName}, {LEGAL.city}. Correo: <ContactEmail />.
      </p>
    </LegalShell>
  );
}
