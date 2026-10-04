import { motion } from "framer-motion";
import { useMotion } from "./MotionConfig";
import type { ReactNode } from "react";

const variants = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -4 },
};

const reducedVariants = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
};

interface PageTransitionProps {
  children: ReactNode;
  className?: string;
}

export function PageTransition({ children, className }: PageTransitionProps) {
  const { reducedMotion } = useMotion();

  return (
    <motion.div
      variants={reducedMotion ? reducedVariants : variants}
      initial="initial"
      animate="animate"
      exit="exit"
      transition={{
        duration: reducedMotion ? 0.1 : 0.25,
        ease: [0.16, 0.84, 0.24, 1],
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
