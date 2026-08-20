"use client";

import { useState } from "react";

const miniMapKey = "kontext.canvas.show-minimap";
const storedBoolean = (key: string, fallback: boolean) => typeof window === "undefined" ? fallback : window.localStorage.getItem(key) !== "false";

export function useCanvasPreferences() {
  const [showMiniMap, setShowMiniMap] = useState(() => storedBoolean(miniMapKey, true));
  const toggleMiniMap = () => setShowMiniMap((visible) => { window.localStorage.setItem(miniMapKey, String(!visible)); return !visible; });
  return { showMiniMap, toggleMiniMap };
}
