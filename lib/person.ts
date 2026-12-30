export type Person = { name: string; initials: string; avatarColor?: string; photoUrl: string | null };

// Cómo se muestra a otra persona a partir de su documento en "users".
// Nunca se usa el mail ni el id como nombre: son datos privados.
export function toPerson(data: any): Person {
  const name = `${data?.firstName ?? ""} ${data?.lastName ?? ""}`.trim() || (data?.displayName ?? "").trim() || "Usuario";
  const words = name.split(/\s+/);
  const initials = data?.initials || ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase();
  return { name, initials, avatarColor: data?.avatarColor || undefined, photoUrl: data?.photoURL || data?.avatar || null };
}
