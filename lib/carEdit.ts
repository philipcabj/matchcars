// Lo que se puede cambiar de un auto ya publicado, como texto de formulario.
export function toCarEdit(data: any) {
  const text = (value: unknown) => (value === null || value === undefined ? "" : String(value));
  const fin = data.financing;
  return {
    price: text(data.price),
    km: text(data.km),
    fuelType: text(data.fuelType ?? data.fuel),
    gearbox: text(data.gearbox ?? data.transmission),
    city: text(data.location?.city ?? data.city),
    province: text(data.location?.province ?? data.province),
    currency: text(data.currency ?? "ARS"),
    // Autos viejos tienen anticipo sin la marca de financiación: sin esto se perdía al guardar.
    acceptsFinancing: !!(data.acceptsFinancing || fin?.downPayment),
    finDownPayment: text(fin?.downPayment || ""),
    finType: text(fin?.type),
    finEntity: text(fin?.entity),
    finRate: text(fin?.rate || ""),
    finMonths: text(fin?.months || ""),
    description: text(data.description),
    featuresText: Array.isArray(data.features) ? data.features.join(", ") : "",
    airbags: text(data.airbags),
    windowsAuto: text(data.windowsAuto),
    wheelType: text(data.wheelType),
    engine: text(data.engine),
    singleOwner: !!data.singleOwner,
    serviceRecords: !!data.serviceRecords,
    vtvValid: !!data.vtvValid,
    papersUpToDate: !!data.papersUpToDate,
    warranty: !!data.warranty,
    transferibleOnline: !!data.transferibleOnline,
    sellingReason: text(data.sellingReason),
    negotiablePrice: !!data.negotiablePrice,
    immediateDelivery: !!data.immediateDelivery,
    acceptsTradeIn: !!(data.flags?.tradeIn || data.acceptsTradeIn),
    tradeInWanted: text(data.tradeInWanted),
    cover: text(data.images?.cover ?? data.coverImage ?? data.cover),
    gallery: (Array.isArray(data.images?.gallery) ? data.images.gallery : Array.isArray(data.additionalImages) ? data.additionalImages : []) as string[],
    video: text(data.video),
  };
}

export type CarEdit = ReturnType<typeof toCarEdit>;

export type FinancingEdit = Pick<CarEdit, "acceptsFinancing" | "finDownPayment" | "finType" | "finEntity" | "finRate" | "finMonths">;

// Lo que se guarda en vehicles.financing.
export function toFinancing(form: FinancingEdit, price: number) {
  if (!form.acceptsFinancing) return null;
  const downPayment = Number(form.finDownPayment) || 0;
  const months = Number(form.finMonths) || null;
  const rate = form.finType === "sin_interes" ? 0 : form.finRate ? Number(form.finRate) || 0 : null;
  if (!(downPayment > 0 || form.finType || months)) return null;
  return {
    downPayment: downPayment > 0 ? downPayment : null,
    type: form.finType || null,
    entity: form.finType === "banco" ? form.finEntity.trim() || null : null,
    months,
    rate,
    monthlyPayment: (price && months && rate !== null && monthlyPayment(price, downPayment, rate, months)) || null,
  };
}

export function monthlyPayment(price: number, downPayment: number, annualRate: number, months: number): number {
  const principal = price - downPayment;
  if (principal <= 0 || months <= 0) return 0;
  if (annualRate === 0) return Math.round(principal / months);
  const r = annualRate / 100 / 12;
  return Math.round((principal * r * Math.pow(1 + r, months)) / (Math.pow(1 + r, months) - 1));
}
