import { OfferCard } from "@/components/OfferCard";
import { Text } from "@/components/ui/Text";
import { useTheme } from "@/contexts/ThemeContext";
import { type DealRole, type DealStage, isMyTurn } from "@/lib/dealState";
import { money } from "@/lib/money";
import type { Offer } from "@/types/commerce";
import { Ionicons } from "@expo/vector-icons";
import React, { useState } from "react";
import { Pressable, ScrollView, TextInput, useWindowDimensions, View } from "react-native";

type Props = {
  stage: DealStage;
  role: DealRole;
  offer: (Offer & { id: string }) | null;
  sale: any;
  locked: boolean;
  keyboardOpen: boolean;
  busy: boolean;
  onAccept: () => Promise<void>;
  onReject: () => Promise<void>;
  onWithdraw: () => Promise<void>;
  onCounter: (amount: number, currency: "ARS" | "USD", note?: string) => Promise<void>;
  onCancelDeal: () => void;
  onDelivered: () => void;
  onReceived: () => void;
  onNotReceived: () => void;
  onRate: (score: number, comment: string) => void;
  onGuide: () => void;
};

const STEPS = ["Oferta", "Acuerdo", "Entrega"];
const DONE: Partial<Record<DealStage, number>> = { offer: 1, agreed: 2, delivery: 3, sold: 3 };

export function DealPanel(props: Props) {
  const { stage, role, offer, sale, keyboardOpen, busy } = props;
  const { theme } = useTheme();
  const { height } = useWindowDimensions();
  const [score, setScore] = useState(0);
  const [comment, setComment] = useState("");
  // Arranca abierto solo si le toca hacer algo; si cambia la etapa vuelve a decidirse.
  const [choice, setChoice] = useState<{ step: string; open: boolean } | null>(null);

  const seller = role === "seller";
  const myRating = seller ? sale?.ratingBySeller : sale?.ratingByBuyer;
  const step = `${stage}-${offer?.id}-${offer?.status}`;
  const expanded = !keyboardOpen && (choice?.step === step ? choice.open : isMyTurn(stage, role, offer?.status, !!myRating || !sale));

  const agreed = money(sale?.finalPrice || offer?.counterAmount || offer?.amount, sale?.finalPrice ? sale.currency : offer?.counterAmount ? offer.counterCurrency ?? offer.currency : offer?.currency);
  const myTurn = isMyTurn(stage, role, offer?.status, true);
  const [title, detail] = ((): [string, string] => {
    switch (stage) {
      case "offer":
        return offer?.status === "countered"
          ? [seller ? `Contraofertaste ${agreed}` : `Te piden ${agreed}`, myTurn ? "Te toca responder" : "Esperando al comprador"]
          : [seller ? `Te ofrecieron ${agreed}` : `Ofreciste ${agreed}`, myTurn ? "Te toca responder" : "Esperando al vendedor"];
      case "expired":
        return ["La oferta venció", seller ? "Nadie la respondió a tiempo" : "Podés hacer otra desde la ficha del auto"];
      case "rejected":
        return [offer?.counterAmount ? "Contraoferta rechazada" : "Oferta rechazada", "Pueden seguir hablando por acá"];
      case "agreed":
        return [`Acordaron ${agreed}`, seller ? "Cuando lo entregues, avisalo acá" : "Falta la entrega"];
      case "delivery":
        return seller ? ["Falta que confirme el comprador", "Le avisamos para que lo haga"] : ["¿Recibiste el auto?", "El vendedor lo marcó como entregado"];
      default:
        return ["Venta cerrada", myRating ? "Ya calificaste" : sale ? `Calificá al ${seller ? "comprador" : "vendedor"}` : "Quedó registrada"];
    }
  })();

  const action = (label: string, onPress: () => void, kind: "main" | "danger", disabled = busy) => (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={({ pressed }) => ({ flexGrow: 1, minHeight: 48, alignItems: "center", justifyContent: "center", paddingHorizontal: 14, borderRadius: 14, backgroundColor: kind === "main" ? theme.buttonBackground : theme.background, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 })}
    >
      <Text style={{ color: kind === "main" ? theme.buttonText : theme.error, fontSize: 15, fontWeight: "800" }}>{label}</Text>
    </Pressable>
  );

  const done = DONE[stage];
  const good = stage === "agreed" || stage === "sold";

  return (
    <View style={{ backgroundColor: theme.card, borderBottomWidth: 1, borderBottomColor: theme.border }}>
      <Pressable
        onPress={() => setChoice({ step, open: !expanded })}
        disabled={keyboardOpen}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${title}. ${detail}`}
        style={{ minHeight: 60, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 8 }}
      >
        <View style={{ flex: 1, gap: 1 }}>
          <Text numberOfLines={1} style={{ color: good ? theme.goodText : theme.title, fontSize: 17, fontWeight: "800", letterSpacing: -0.4 }}>{title}</Text>
          <Text numberOfLines={1} style={{ color: myTurn ? theme.accent : theme.textMuted, fontSize: 14, fontWeight: myTurn ? "700" : "500" }}>{detail}</Text>
        </View>
        {!keyboardOpen && <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={20} color={theme.textMuted} />}
      </Pressable>

      {expanded && (
        <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, maxHeight: height * 0.42 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 14, gap: 12 }}>
          {!!done && (
            <View accessible accessibilityLabel={`Paso ${done} de ${STEPS.length}: ${STEPS[done - 1]}`} style={{ flexDirection: "row", gap: 5 }}>
              {STEPS.map((s, i) => (
                <View key={s} style={{ flex: 1, gap: 5 }}>
                  <View style={{ height: 7, borderRadius: 4, backgroundColor: i < done ? theme.accentBright : theme.border }} />
                  <Text style={{ fontSize: 13, fontWeight: i === done - 1 ? "800" : "600", color: i === done - 1 ? theme.accentSoftText : theme.textMuted }}>{s}</Text>
                </View>
              ))}
            </View>
          )}

          {(stage === "offer" || stage === "expired" || stage === "rejected") && offer && (
            <OfferCard bare locked={props.locked} offer={offer} viewerRole={role} onAccept={props.onAccept} onReject={props.onReject} onCounter={props.onCounter} onWithdraw={props.onWithdraw} />
          )}

          {(stage === "agreed" || stage === "delivery") && (
            <Pressable onPress={props.onGuide} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12, opacity: pressed ? 0.7 : 1 })}>
              <Ionicons name="document-text-outline" size={24} color={theme.accent} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontSize: 16, fontWeight: "700" }}>Cómo transferir el auto</Text>
                <Text style={{ color: theme.textMuted, fontSize: 14 }}>Pasos, costos y qué hace cada uno</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
            </Pressable>
          )}
          {stage === "agreed" && (
            <View style={{ flexDirection: "row", gap: 8 }}>
              {seller && action(busy ? "Guardando…" : "Ya lo entregué", props.onDelivered, "main")}
              {action("Cancelar acuerdo", props.onCancelDeal, "danger")}
            </View>
          )}
          {stage === "delivery" && !seller && (
            <View style={{ flexDirection: "row", gap: 8 }}>
              {action("Sí, lo recibí", props.onReceived, "main")}
              {action("No lo recibí", props.onNotReceived, "danger")}
            </View>
          )}

          {stage === "sold" && !!sale && (
            <>
              <View style={{ flexDirection: "row", gap: 2, marginLeft: -8 }}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <Pressable key={n} onPress={() => setScore(n)} disabled={!!myRating} accessibilityRole="button" accessibilityLabel={`${n} ${n === 1 ? "estrella" : "estrellas"}`} accessibilityState={{ selected: (myRating?.score ?? score) === n }} style={{ width: 46, height: 46, alignItems: "center", justifyContent: "center" }}>
                    <Ionicons name={n <= (myRating?.score ?? score) ? "star" : "star-outline"} size={32} color={theme.accentBright} />
                  </Pressable>
                ))}
              </View>
              {!myRating && score > 0 && (
                <>
                  <TextInput
                    value={comment}
                    onChangeText={setComment}
                    accessibilityLabel="Comentario"
                    placeholder="Contá cómo te fue (opcional)"
                    placeholderTextColor={theme.textMuted}
                    multiline
                    style={{ minHeight: 60, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: theme.background, color: theme.text, fontSize: 16, textAlignVertical: "top" }}
                  />
                  {action(busy ? "Enviando…" : "Enviar calificación", () => props.onRate(score, comment.trim()), "main")}
                </>
              )}
            </>
          )}
        </ScrollView>
      )}
    </View>
  );
}
