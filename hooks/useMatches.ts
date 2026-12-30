import { useAuth } from "@/contexts/AuthContext";
import { db } from "@/lib/firebase";
import { toPerson, type Person } from "@/lib/person";
import { toVehicle } from "@/lib/toVehicle";
import type { Vehicle } from "@/types/vehicle";
import { collection, doc, getDoc, onSnapshot, query, where } from "firebase/firestore";
import { useEffect, useMemo, useState } from "react";
import { Platform } from "react-native";

export type Match = { userId: string; person: Person; mine: Vehicle; theirs: Vehicle };

const HIDDEN = ["rejected", "blocked", "deleted"];
// Entre varios autos se muestra uno que todavía se pueda conseguir.
const pick = (cars: Vehicle[]) => cars.find((v) => v.published) ?? cars[0];

// Match: a los dos les gustó un auto del otro. En la web no se usa.
export function useMatches(): { matches: Match[]; loading: boolean } {
  const { user, blockedUserIds } = useAuth();
  const uid = Platform.OS === "web" ? undefined : user?.uid;
  const [myCars, setMyCars] = useState<{ car: Vehicle; likedBy: string[] }[] | null>(null);
  const [liked, setLiked] = useState<{ id: string; ownerId: string }[] | null>(null);
  // null: el auto ya no existe o no se pudo leer
  const [cars, setCars] = useState<Record<string, Vehicle | null>>({});
  const [people, setPeople] = useState<Record<string, Person>>({});

  useEffect(() => {
    setMyCars(null);
    setLiked(null);
    if (!uid) return;
    const unsubCars = onSnapshot(
      query(collection(db, "vehicles"), where("userId", "==", uid)),
      (snap) => setMyCars(snap.docs
        .filter((d) => !HIDDEN.includes(d.data().status))
        .map((d) => ({ car: toVehicle(d.id, d.data()), likedBy: Array.isArray(d.data().likedBy) ? d.data().likedBy : [] }))),
      () => setMyCars([]),
    );
    const unsubLiked = onSnapshot(
      collection(db, "users", uid, "favorites"),
      (snap) => setLiked(snap.docs
        .map((d) => ({ id: String(d.data().vehicleId || d.id), ownerId: d.data().vehicleOwnerId as string }))
        .filter((f) => f.ownerId && f.ownerId !== uid)),
      () => setLiked([]),
    );
    return () => { unsubCars(); unsubLiked(); };
  }, [uid]);

  // Solo la gente con la que hay match: no hace falta leer nada de los demás.
  const pairs = useMemo(() => {
    if (!myCars || !liked) return [];
    return Array.from(new Set(liked.map((f) => f.ownerId)))
      .filter((other) => !blockedUserIds.includes(other))
      .map((other) => ({
        userId: other,
        mine: myCars.filter((c) => c.likedBy.includes(other)).map((c) => c.car),
        theirIds: liked.filter((f) => f.ownerId === other).map((f) => f.id),
      }))
      .filter((p) => p.mine.length > 0);
  }, [myCars, liked, blockedUserIds]);

  const carKey = pairs.flatMap((p) => p.theirIds).sort().join(",");
  useEffect(() => {
    if (!carKey) return;
    const unsubs = carKey.split(",").map((id) =>
      onSnapshot(
        doc(db, "vehicles", id),
        (snap) => {
          const data = snap.data();
          setCars((prev) => ({ ...prev, [id]: data && !HIDDEN.includes(data.status) ? toVehicle(id, data) : null }));
        },
        () => setCars((prev) => ({ ...prev, [id]: null })),
      ));
    return () => unsubs.forEach((u) => u());
  }, [carKey]);

  const peopleKey = pairs.map((p) => p.userId).sort().join(",");
  useEffect(() => {
    if (!peopleKey) return;
    peopleKey.split(",").forEach((id) => {
      getDoc(doc(db, "users", id))
        .then((snap) => setPeople((prev) => ({ ...prev, [id]: toPerson(snap.data()) })))
        .catch(() => setPeople((prev) => ({ ...prev, [id]: toPerson(null) })));
    });
  }, [peopleKey]);

  const matches = pairs.flatMap((p): Match[] => {
    const theirs = p.theirIds.map((id) => cars[id]).filter((v): v is Vehicle => !!v);
    const person = people[p.userId];
    return theirs.length > 0 && person ? [{ userId: p.userId, person, mine: pick(p.mine), theirs: pick(theirs) }] : [];
  });
  const resolving = pairs.some((p) => !people[p.userId] || p.theirIds.some((id) => !(id in cars)));

  return { matches, loading: !!uid && (!myCars || !liked || resolving) };
}
