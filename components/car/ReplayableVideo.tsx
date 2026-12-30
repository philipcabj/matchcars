import { Text } from "@/components/ui/Text";
import { Ionicons } from "@expo/vector-icons";
import { ResizeMode, Video } from "expo-av";
import React, { useRef, useState } from "react";
import { StyleProp, StyleSheet, TouchableOpacity, View, ViewStyle } from "react-native";

type Props = { uri: string; resizeMode: ResizeMode; shouldPlay?: boolean; isMuted?: boolean; style?: StyleProp<ViewStyle>; useNativeControls?: boolean };

export function ReplayableVideo({ uri, resizeMode, shouldPlay, isMuted, style, useNativeControls = true }: Props) {
  const videoRef = useRef<Video>(null);
  const [showReplay, setShowReplay] = useState(false);

  return (
    <View style={[{ overflow: "hidden" }, style]}>
      <Video
        ref={videoRef}
        source={{ uri }}
        style={{ width: "100%", height: "100%" }}
        useNativeControls={useNativeControls}
        resizeMode={resizeMode}
        isLooping={false}
        shouldPlay={shouldPlay}
        isMuted={isMuted}
        onPlaybackStatusUpdate={(status) => {
          if (status.isLoaded && status.didJustFinish) setShowReplay(true);
          else if (status.isLoaded && status.isPlaying) setShowReplay(false);
        }}
      />
      {showReplay && (
        <View style={[StyleSheet.absoluteFill, { justifyContent: "center", alignItems: "center", backgroundColor: "rgba(0,0,0,0.4)", zIndex: 10 }]}>
          <TouchableOpacity
            onPress={() => {
              videoRef.current?.replayAsync();
              setShowReplay(false);
            }}
            style={{ padding: 10, alignItems: "center" }}
          >
            <Ionicons name="refresh-circle" size={70} color="#FFF" />
            <Text style={{ color: "#FFF", fontWeight: "700", textAlign: "center" }}>Ver de nuevo</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}
