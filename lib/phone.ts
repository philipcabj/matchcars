// La gente carga el teléfono de mil formas ("0341 15 555-0000", "341 5550000",
// "+54 341..."): wa.me solo abre el chat con 54 9 + área + número.
export function waNumber(phone: string): string {
  let d = phone.replace(/\D/g, "").replace(/^00/, "");
  if (phone.trim().startsWith("+") && !d.startsWith("54")) return d; // otro país
  if (d.startsWith("54") && d.length >= 12) d = d.slice(2).replace(/^9/, "");
  d = d.replace(/^0/, "");
  if (d.length === 12) d = d.replace(/^(11(?=15\d{8}$)|[23]\d{2}(?=15\d{7}$)|[23]\d{3}(?=15\d{6}$))15/, "$1");
  return d.length === 10 ? `549${d}` : phone.replace(/\D/g, "");
}
