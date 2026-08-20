"use client";

import { useState } from "react";

export function useNodeRawOutput() {
  const [isOpen, setIsOpen] = useState(false);
  return { isOpen, toggle: () => setIsOpen((value) => !value) };
}
