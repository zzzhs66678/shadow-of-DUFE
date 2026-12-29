"use client";

import { lazy, Suspense, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { teachingHall } from "./teaching-halls";
import type { MapOptions } from "./TeachingMap";
import styles from "./building-link.module.css";

const TeachingMap = lazy(() => import("./TeachingMap").catch(() => ({
  default: function Unavailable({ onClose }: { onClose: () => void }) {
    return <button type="button" className={styles.error} onClick={onClose}>地图未能载入，点此关闭</button>;
  },
})));

export function BuildingMapButton({ children, inline, ...options }: MapOptions & {
  children: ReactNode;
  inline?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const destination = teachingHall(options.destination);
  if (!destination) return <>{children}</>;
  return (
    <>
      <button type="button" data-export-ignore="true" aria-haspopup="dialog" aria-expanded={open}
        className={inline ? styles.location : undefined}
        onClick={() => setOpen(true)}>
        {children}
      </button>
      {open && createPortal(
        <Suspense fallback={<button type="button" className={styles.error} onClick={() => setOpen(false)}>取消加载地图</button>}>
          <TeachingMap {...options} destination={destination} onClose={() => setOpen(false)} />
        </Suspense>, document.body)}
    </>
  );
}
