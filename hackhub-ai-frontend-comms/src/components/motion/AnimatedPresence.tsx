import { motion, AnimatePresence as FramerAnimatePresence } from "framer-motion";
import { useMotion } from "./MotionConfig";
import type { ReactNode } from "react";

type AnimationType = "fade" | "slide-up" | "slide-down" | "scale" | "slide-right";

type VariantTarget = Record<string, number>;

const animationVariants: Record<AnimationType, { initial: VariantTarget; animate: VariantTarget; exit: VariantTarget }> = {
  fade: {
    initial: { opacity: 0 },
    animate: { opacity: 1 },
    exit: { opacity: 0 },
  },
  "slide-up": {
    initial: { opacity: 0, y: 16 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: -8 },
  },
  "slide-down": {
    initial: { opacity: 0, y: -16 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: 8 },
  },
  "slide-right": {
    initial: { opacity: 0, x: -16 },
    animate: { opacity: 1, x: 0 },
    exit: { opacity: 0, x: 16 },
  },
  scale: {
    initial: { opacity: 0, scale: 0.95 },
    animate: { opacity: 1, scale: 1 },
    exit: { opacity: 0, scale: 0.97 },
  },
};

interface AnimatedItemProps {
  children: ReactNode;
  animation?: AnimationType;
  duration?: number;
  delay?: number;
  className?: string;
}

export function AnimatedItem({
  children,
  animation = "fade",
  duration = 0.25,
  delay = 0,
  className,
}: AnimatedItemProps) {
  const { reducedMotion } = useMotion();
  const vars = animationVariants[animation];

  return (
    <motion.div
      initial={reducedMotion ? { opacity: 0 } : vars.initial}
      animate={reducedMotion ? { opacity: 1 } : vars.animate}
      exit={reducedMotion ? { opacity: 0 } : vars.exit}
      transition={{
        duration: reducedMotion ? 0.05 : duration,
        delay: reducedMotion ? 0 : delay,
        ease: [0.16, 0.84, 0.24, 1],
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

interface AnimatedPresenceProps {
  children: ReactNode;
  mode?: "sync" | "wait" | "popLayout";
}

export function AnimatedPresence({ children, mode = "wait" }: AnimatedPresenceProps) {
  return (
    <FramerAnimatePresence mode={mode}>
      {children}
    </FramerAnimatePresence>
  );
}
