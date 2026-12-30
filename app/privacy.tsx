import { LegalPage } from "@/components/LegalPage";
import React from "react";

// Mismo texto y misma fecha que marketplace/src/app/privacidad/page.tsx: si cambia uno, cambiar el otro.
const SECTIONS = [
  {
    title: "1. Introducción",
    content: "Matchcars respeta tu privacidad y se compromete a proteger tus datos personales. Esta política de privacidad te informará sobre cómo cuidamos tus datos cuando visitas nuestra aplicación móvil y te informará sobre tus derechos de privacidad y cómo la ley te protege.",
  },
  {
    title: "2. Información que recopilamos",
    content: "Podemos recopilar, usar, almacenar y transferir diferentes tipos de datos personales sobre ti, que incluyen: Datos de Identidad (nombre, apellido), Datos de Contacto (email, teléfono), Datos Técnicos (dirección IP, tipo de dispositivo), y Datos de Perfil (intereses, preferencias, historial de compras y vehículos publicados).",
  },
  {
    title: "3. Cómo usamos tu información",
    content: "Solo usaremos tus datos personales cuando la ley nos lo permita. Más comúnmente, usaremos tus datos personales en las siguientes circunstancias: Para registrarte como nuevo cliente, para procesar y entregar tu pedido (incluyendo gestionar pagos, tarifas y cargos), y para gestionar nuestra relación contigo. También podemos enviarte por email novedades de MatchCars, como autos que bajaron de precio o herramientas para vender el tuyo. Podés dejar de recibirlas cuando quieras, sin costo, desde el link «Dejar de recibir novedades» al pie de cada mail.",
  },
  {
    title: "4. Seguridad de los datos",
    content: "Hemos implementado medidas de seguridad apropiadas para evitar que tus datos personales se pierdan accidentalmente, se usen o se acceda a ellos de manera no autorizada, se alteren o se divulguen.",
  },
  {
    title: "5. Retención de datos",
    content: "Solo conservaremos tus datos personales durante el tiempo que sea necesario para cumplir con los fines para los que los recopilamos, incluso para cumplir con cualquier requisito legal, contable o de informes.",
  },
  {
    title: "6. Eliminación de cuenta",
    content: "Puedes solicitar la eliminación de tu cuenta y todos los datos asociados en cualquier momento desde la configuración de tu perfil en la aplicación o contactándonos directamente.",
  },
  {
    title: "7. Contacto",
    content: "Si tienes alguna pregunta sobre esta política de privacidad o nuestras prácticas de privacidad, contáctanos a través de nuestro soporte en la aplicación.",
  },
];

export default function PrivacyScreen() {
  return <LegalPage title="Tu" accent="privacidad" updated="4 de noviembre de 2026" sections={SECTIONS} />;
}
