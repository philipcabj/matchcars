// functions/src/eventMails.ts
// Mails de avisos (mensaje, me gusta, oferta, venta, baja de precio, revisión de la publicación).
// Antes los escribía la app en la colección `mail`, así que cualquiera con cuenta
// podía mandar el texto que quisiera a nombre de MatchCars. Ahora salen de acá:
// se disparan con el registro que la app ya guarda (también la versión publicada),
// se verifican contra la base y el texto lo arma el servidor.
// El portal manda los suyos (portal/src/lib/notify-mail.ts) y no escribe
// offer_notifications, así que no se duplican. La revisión sale de acá también
// cuando se hace desde el portal.
import { onDocumentCreated, onDocumentUpdated } from "firebase-functions/v2/firestore";
import * as admin from "firebase-admin";
import { userEmail } from "./userEmail";

type Data = admin.firestore.DocumentData;

const APP_NAME = "MatchCars";
const ACCENT_COLOR = "#00A3FF";
const APP_URL = "https://matchcars.app";
const PLAY_URL = "https://play.google.com/store/apps/details?id=com.matchcars.app";
const APPLE_URL = "https://apps.apple.com/app/id6757968664";

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

const buildTemplate = (
  icon: string,
  title: string,
  body: string,
  ctaText: string,
  ctaLink: string
): string => `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
</head>
<body style="margin:0;padding:0;background:#f0f2f5;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;color:#333;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0f2f5;padding:32px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:560px;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.08);">

        <!-- Header -->
        <tr>
          <td style="background:#0E1117;padding:24px 32px;text-align:center;">
            <span style="font-size:26px;font-weight:800;color:#fff;letter-spacing:-0.5px;">
              Match<span style="color:${ACCENT_COLOR};">Cars</span>
            </span>
          </td>
        </tr>

        <!-- Icon -->
        <tr>
          <td style="padding:36px 32px 0;text-align:center;">
            <div style="display:inline-block;background:#f0f7ff;border-radius:50%;width:64px;height:64px;line-height:64px;font-size:30px;text-align:center;">
              ${icon}
            </div>
          </td>
        </tr>

        <!-- Body -->
        <tr>
          <td style="padding:24px 40px 8px;text-align:center;">
            <h1 style="margin:0 0 12px;font-size:22px;font-weight:700;color:#0E1117;">${title}</h1>
            <p style="margin:0;font-size:15px;line-height:1.6;color:#555;">${body}</p>
          </td>
        </tr>

        <!-- CTA -->
        <tr>
          <td style="padding:28px 40px 36px;text-align:center;">
            <a href="${ctaLink}"
               style="display:inline-block;background:${ACCENT_COLOR};color:#fff;text-decoration:none;padding:14px 32px;border-radius:50px;font-weight:700;font-size:15px;">
              ${ctaText}
            </a>
          </td>
        </tr>

        <!-- Divider -->
        <tr>
          <td style="padding:0 40px;">
            <hr style="border:none;border-top:1px solid #eee;margin:0;" />
          </td>
        </tr>

        <!-- App links -->
        <tr>
          <td style="padding:24px 40px;text-align:center;">
            <p style="margin:0 0 12px;font-size:13px;color:#888;">También podés abrir la app desde acá:</p>
            <a href="${APPLE_URL}" style="display:inline-block;margin:0 6px;color:${ACCENT_COLOR};font-size:13px;font-weight:600;text-decoration:none;">📱 App Store</a>
            <span style="color:#ccc;">·</span>
            <a href="${PLAY_URL}" style="display:inline-block;margin:0 6px;color:${ACCENT_COLOR};font-size:13px;font-weight:600;text-decoration:none;">🤖 Google Play</a>
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="background:#f8f9fa;padding:20px 40px;text-align:center;border-top:1px solid #eee;">
            <p style="margin:0;font-size:12px;color:#aaa;line-height:1.5;">
              Recibís este correo porque tenés una cuenta en ${APP_NAME}.<br/>
              <a href="${APP_URL}" style="color:#aaa;text-decoration:underline;">${APP_URL}</a>
            </p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;

const read = async (path: string): Promise<Data | undefined> => (await admin.firestore().doc(path).get()).data();

const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}...` : text);
const nameOf = (user?: Data) => short(`${user?.firstName ?? ""} ${user?.lastName ?? ""}`.trim() || String(user?.displayName ?? "").trim() || "Un usuario", 60);
const carOf = (vehicle?: Data) => short(`${vehicle?.brand ?? ""} ${vehicle?.model ?? ""}`.trim(), 60) || "el auto";
const money = (amount: unknown, currency: unknown) => `${currency === "USD" ? "USD" : "ARS"} ${Number(amount).toLocaleString("es-AR")}`;

// `key` es el id del documento: el mismo aviso no sale dos veces, aunque
// Firebase repita el evento o alguien ponga y saque el me gusta.
async function send(key: string, uid: string, mail: { subject: string; icon: string; title: string; body: string; cta: string; link?: string }) {
  const email = await userEmail(uid);
  if (!email) return;
  try {
    await admin.firestore().doc(`mail/${key}`).create({
      to: [email],
      toUids: [uid],
      from: `${APP_NAME} <noreply@matchcars.app>`,
      message: { subject: mail.subject, html: buildTemplate(mail.icon, mail.title, mail.body, mail.cta, mail.link ?? APP_URL) },
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  } catch (e) {
    if ((e as { code?: number }).code !== 6) throw e; // 6 = ya existe
  }
}

// ─── Mensajes ───────────────────────────────────────────────────────────────

// Mensajes automáticos de una negociación: ya tienen su propio mail.
const DEAL_MESSAGE = /^(Oferta aceptada|Oferta rechazada|Oferta retirada|Contraoferta rechazada|Contraoferta: )/;

export const mailOnMessage = onDocumentCreated("conversations/{convId}/messages/{messageId}", async (event) => {
  const message = event.data?.data();
  const text = String(message?.text ?? "").trim();
  if (!message?.senderId || !text || message.type || message.kind || DEAL_MESSAGE.test(text)) return;

  const conversation = await read(`conversations/${event.params.convId}`);
  const recipients: string[] = (conversation?.members ?? []).filter((uid: string) => uid !== message.senderId);
  if (!recipients.length) return;

  const [sender, vehicle] = await Promise.all([
    read(`users/${message.senderId}`),
    conversation?.vehicleId ? read(`vehicles/${conversation.vehicleId}`) : undefined,
  ]);
  const name = nameOf(sender);
  const preview = `<br/><br/><em style="color:#444;">"${escapeHtml(short(text, 50))}"</em>`;
  await Promise.all(recipients.map((uid) => send(`message_${event.params.messageId}_${uid}`, uid, {
    subject: vehicle ? `Consulta por ${carOf(vehicle)}` : `Nuevo mensaje de ${name}`,
    icon: "💬",
    title: vehicle ? `Consulta por ${escapeHtml(carOf(vehicle))}` : "Nuevo mensaje",
    body: vehicle
      ? `<strong>${escapeHtml(name)}</strong> te escribió sobre <strong>${escapeHtml(carOf(vehicle))}</strong>:${preview}`
      : `<strong>${escapeHtml(name)}</strong> te envió un mensaje:${preview}`,
    cta: "Responder",
  })));
});

// ─── Me gusta y match ───────────────────────────────────────────────────────

export const mailOnFavorite = onDocumentCreated("users/{userId}/favorites/{vehicleId}", async (event) => {
  const { userId, vehicleId } = event.params;
  const vehicle = await read(`vehicles/${vehicleId}`);
  const ownerId: string | undefined = vehicle?.userId;
  if (!ownerId || ownerId === userId) return;

  const [liker, mine] = await Promise.all([
    read(`users/${userId}`),
    admin.firestore().collection("vehicles").where("userId", "==", userId).where("likedBy", "array-contains", ownerId).limit(1).get(),
  ]);
  const name = nameOf(liker);
  const car = escapeHtml(carOf(vehicle));
  await send(`like_${userId}_${vehicleId}`, ownerId, mine.empty
    ? {
        subject: `¡A ${name} le gustó tu auto!`, icon: "❤️", title: "¡Tenés un nuevo Like!",
        body: `<strong>${escapeHtml(name)}</strong> le dio like a tu <strong>${car}</strong>.<br/>Entrá a la app para ver si hay un Match.`,
        cta: "Ver en MatchCars",
      }
    : {
        subject: `¡Tenés un nuevo Match con ${name}!`, icon: "🤝", title: "¡Es un Match!",
        body: `¡Buenas noticias! A <strong>${escapeHtml(name)}</strong> le gustó tu <strong>${car}</strong>, y a vos te gustó un auto suyo.<br/>Ahora pueden hablar directamente para cerrar el trato.`,
        cta: "Ir al chat",
      });
});

// ─── Ofertas ────────────────────────────────────────────────────────────────

// El aviso lo puede crear cualquiera: solo dice qué mirar. Todo lo demás
// (partes, estado, monto, auto) sale de la oferta, la venta y el auto reales.
export const mailOnOfferNotification = onDocumentCreated("users/{userId}/offer_notifications/{notificationId}", async (event) => {
  const uid = event.params.userId;
  const { type, offerId } = event.data?.data() ?? {};
  if (typeof offerId !== "string" || !offerId || offerId.includes("/")) return;
  const offer = await read(`offers/${offerId}`);
  if (!offer?.vehicleId || !offer.buyerId || (uid !== offer.sellerId && uid !== offer.buyerId)) return;
  const vehicle = await read(`vehicles/${offer.vehicleId}`);
  if (!vehicle || vehicle.userId !== offer.sellerId) return;

  const isSeller = uid === offer.sellerId;
  const car = carOf(vehicle);
  const boldCar = `<strong>${escapeHtml(car)}</strong>`;

  if (type === "offer_received" && isSeller) {
    const name = nameOf(await read(`users/${offer.buyerId}`));
    return send(`offer_received_${offerId}`, uid, {
      subject: `${name} ofertó por tu ${car}`, icon: "💰", title: "¡Recibiste una oferta!",
      body: `<strong>${escapeHtml(name)}</strong> ofertó <strong>${money(offer.amount, offer.currency)}</strong> por tu ${boldCar}.<br/>Entrá a la app para responder.`,
      cta: "Ver oferta",
    });
  }
  if (type === "counter_received" && !isSeller && offer.status === "countered") {
    const name = nameOf(await read(`users/${offer.sellerId}`));
    return send(`counter_received_${offerId}_${Number(offer.counterAmount)}`, uid, {
      subject: `Te hicieron una contraoferta por ${car}`, icon: "🔄", title: "Te hicieron una contraoferta",
      body: `<strong>${escapeHtml(name)}</strong> te contraofertó <strong>${money(offer.counterAmount, offer.counterCurrency)}</strong> por el ${boldCar}.<br/>Entrá a la app para responder.`,
      cta: "Ver contraoferta",
    });
  }
  if ((type === "offer_accepted" || type === "counter_accepted") && isSeller === (type === "counter_accepted") && offer.status === "accepted") {
    const what = isSeller ? "contraoferta" : "oferta";
    const amount = offer.counterAmount ? money(offer.counterAmount, offer.counterCurrency) : money(offer.amount, offer.currency);
    return send(`${type}_${offerId}`, uid, {
      subject: `¡Tu ${what} por ${car} fue aceptada!`, icon: "🤝", title: `¡Tu ${what} fue aceptada!`,
      body: `Llegaron a un acuerdo por <strong>${amount}</strong> por el ${boldCar}.<br/>Coordiná los detalles finales por el chat.`,
      cta: "Ir al chat",
    });
  }
  if (type === "deal_canceled" && offer.status === "withdrawn") {
    return send(`deal_canceled_${offerId}`, uid, {
      subject: `El acuerdo por ${car} fue cancelado`, icon: "⚠️", title: "Acuerdo cancelado",
      body: `El acuerdo por el ${boldCar} fue cancelado por la otra parte.`,
      cta: "Ver chat",
    });
  }
  if (type === "vehicle_sold" && !isSeller) {
    const sale = await read(`sales/${offer.vehicleId}`);
    if (sale?.buyerId !== uid || sale.sellerId !== offer.sellerId || sale.confirmedByBuyer !== null) return;
    return send(`vehicle_sold_${offerId}_${sale.soldAt?.toMillis?.() ?? 0}`, uid, {
      subject: `Confirmá la recepción de tu ${car}`, icon: "🎉", title: "¿Ya recibiste tu auto?",
      body: `El vendedor marcó el ${boldCar} como entregado.<br/>Entrá a la app y confirmá que lo recibiste.`,
      cta: "Ver detalles",
    });
  }
});

// ─── El comprador confirma o rechaza la entrega ─────────────────────────────

export const mailOnSaleAnswer = onDocumentUpdated("sales/{vehicleId}", async (event) => {
  const before = event.data?.before.data();
  const sale = event.data?.after.data();
  if (!sale?.buyerId || before?.confirmedByBuyer !== null || typeof sale.confirmedByBuyer !== "boolean") return;
  if (sale.confirmedAutomatically) return; // ya avisa resolvePendingSaleConfirmations
  const vehicle = await read(`vehicles/${event.params.vehicleId}`);
  if (!vehicle || vehicle.userId !== sale.sellerId) return;

  const car = carOf(vehicle);
  const boldCar = `<strong>${escapeHtml(car)}</strong>`;
  await send(`sale_answer_${event.id.replace(/\//g, "_")}`, sale.sellerId, sale.confirmedByBuyer
    ? { subject: `¡Venta confirmada! ${car}`, icon: "🎉", title: "¡Venta confirmada!", body: `El comprador confirmó que recibió el ${boldCar}.<br/>¡Felicitaciones por tu venta!`, cta: "Ver detalles" }
    : { subject: `${car}: el comprador indicó que no lo recibió`, icon: "⚠️", title: "La venta no se confirmó", body: `El comprador indicó que no recibió el ${boldCar}. La publicación volvió a estar disponible.`, cta: "Ver chat" });
});

// ─── Baja de precio ─────────────────────────────────────────────────────────

export const mailOnPriceDrop = onDocumentCreated("users/{userId}/price_alert_notifications/{notificationId}", async (event) => {
  const uid = event.params.userId;
  const { vehicleId, vehicleData } = event.data?.data() ?? {};
  const newPrice = Number(vehicleData?.price);
  if (typeof vehicleId !== "string" || !vehicleId || vehicleId.includes("/") || !(newPrice > 0)) return;
  if (!(await read(`vehicles/${vehicleId}/price_alerts/${uid}`))) return; // solo a quien pidió el aviso

  // La app avisa un instante antes de guardar el precio: se espera a que sea cierto.
  for (let i = 0; i < 10; i++) {
    const vehicle = await read(`vehicles/${vehicleId}`);
    if (!vehicle) return;
    if (Number(vehicle.price) === newPrice) {
      const car = carOf(vehicle);
      const price = money(vehicle.price, vehicle.currency);
      return send(`price_drop_${uid}_${vehicleId}_${newPrice}`, uid, {
        subject: `¡Bajó de precio! ${car}`, icon: "🏷️", title: "¡Bajó de precio!",
        body: `El <strong>${escapeHtml(car)}</strong> que te interesa bajó a <strong>${price}</strong>.`,
        cta: "Ver publicación", link: `${APP_URL}/car/${vehicleId}`,
      });
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
});

// ─── Revisión de publicaciones ──────────────────────────────────────────────

// Al aprobar o rechazar, la app y el portal dejan este aviso; el mail sale de acá.
export const mailOnReview = onDocumentCreated("users/{userId}/system_notifications/{notificationId}", async (event) => {
  const uid = event.params.userId;
  const { type, vehicleId, rejectionReason } = event.data?.data() ?? {};
  if ((type !== "vehicle_approved" && type !== "vehicle_rejected") || typeof vehicleId !== "string" || !vehicleId || vehicleId.includes("/")) return;
  const vehicle = await read(`vehicles/${vehicleId}`);
  if (vehicle?.userId !== uid) return;

  const boldCar = `<strong>${escapeHtml(carOf(vehicle))}</strong>`;
  const reason = rejectionReason ? `<br/><br/>Motivo: <em>"${escapeHtml(String(rejectionReason))}"</em>` : "";
  await send(`review_${event.params.notificationId}`, uid, type === "vehicle_approved"
    ? {
        subject: "¡Tu publicación ya está activa!", icon: "✅", title: "¡Tu publicación ya está activa!",
        body: `Revisamos ${boldCar} y ya está publicado. A partir de ahora es visible para todos los compradores en MatchCars.`,
        cta: "Ver mi publicación", link: `${APP_URL}/car/${vehicleId}`,
      }
    : {
        subject: "Tu publicación fue rechazada para corrección", icon: "⚠️", title: "Publicación rechazada",
        body: `Un moderador revisó ${boldCar} y la marcó como rechazada para que la corrijas.${reason}<br/><br/>Corregí los datos y volvé a publicarla.`,
        cta: "Editar publicación",
      });
});
