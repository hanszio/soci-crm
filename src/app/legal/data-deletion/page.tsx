import type { Metadata } from "next";
import { ContactEmail, H2, LegalShell, ReviewNote, UL } from "@/components/legal/legal-shell";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: `Eliminación de datos — ${LEGAL.brandName}`,
  description: `Cómo solicitar la eliminación de tus datos en ${LEGAL.brandName} y qué se elimina.`,
};

export default function DataDeletionPage() {
  return (
    <LegalShell
      title="Eliminación de datos"
      intro={`Aquí explicamos cómo un usuario o un negocio puede pedir que se eliminen sus datos de ${LEGAL.brandName}.`}
    >
      <ReviewNote />

      <H2>1. Cómo solicitar la eliminación</H2>
      <UL>
        <li>
          <strong>Por correo:</strong> escribe a <ContactEmail /> con el asunto «Eliminación de
          datos». Indica el nombre de tu negocio o tu nombre, el correo de la cuenta o el número de
          WhatsApp involucrado, y qué quieres eliminar. Podemos pedirte verificar tu identidad.
        </li>
        <li>
          <strong>Desde {LEGAL.brandName}:</strong> el propietario de la cuenta puede desconectar
          WhatsApp en la configuración de WhatsApp y solicitar la eliminación de la cuenta desde la
          misma aplicación.
        </li>
      </UL>
      <p>
        Si eres cliente final de un negocio que usa {LEGAL.brandName}, puedes pedir el borrado de
        tu conversación por correo o directamente a ese negocio, que es quien decide sobre tus
        datos.
      </p>

      <H2>2. Qué se elimina</H2>
      <UL>
        <li>La cuenta del negocio y de sus usuarios.</li>
        <li>Conversaciones, mensajes, contactos y archivos multimedia asociados.</li>
        <li>Los identificadores de activos de Meta y los tokens de acceso almacenados.</li>
        <li>La configuración del agente de IA y los datos de conocimiento cargados.</li>
      </UL>
      <p>
        Podemos conservar, por el tiempo que exija la ley, solo lo estrictamente necesario para
        obligaciones legales o contables y registros de seguridad mínimos.
      </p>

      <H2>3. Plazo</H2>
      <p>
        Atendemos la solicitud y eliminamos los datos en un plazo máximo de <strong>30 días</strong>{" "}
        desde que confirmamos tu solicitud. Las copias de seguridad se sobrescriben en su ciclo
        normal de rotación.
      </p>

      <H2>4. Revocar el acceso desde Meta</H2>
      <p>
        Puedes retirar el acceso de {LEGAL.brandName} en cualquier momento desde la configuración
        de Meta Business: en <em>Configuración del negocio → Integraciones → Aplicaciones</em>,
        elimina la aplicación «{LEGAL.brandName}». Al hacerlo, la aplicación pierde el permiso para
        acceder a tu cuenta de WhatsApp Business y deja de recibir y enviar mensajes. Esto revoca
        el acceso pero no borra por sí solo los datos ya guardados en {LEGAL.brandName}; para
        eliminarlos usa alguno de los métodos de la sección 1.
      </p>

      <H2>5. Más información</H2>
      <p>
        Consulta la{" "}
        <a className="text-accent-text underline underline-offset-4" href="/legal/privacy">
          Política de privacidad
        </a>{" "}
        para conocer tus derechos de acceso, rectificación, cancelación y oposición.
      </p>
    </LegalShell>
  );
}
