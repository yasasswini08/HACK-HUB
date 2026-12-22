import { useCallback, useEffect, useId, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useMotion } from "@/components/motion/MotionConfig";

interface IntroAnimationProps {
  onComplete: () => void;
  text?: string;
}

const MORPH_MS = 1400;
const HOLD_MS = 200;
const FADE_MS = 300;

export function IntroAnimation({
  onComplete,
  text = "HackHub AI",
}: IntroAnimationProps) {
  const { reducedMotion } = useMotion();
  const [visible, setVisible] = useState(true);
  const completedRef = useRef(false);

  const rawId = useId().replace(/:/g, "");
  const filterId = `goo-${rawId}`;
  const blurAnimId = `blur-${rawId}`;

  const dismiss = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    setVisible(false);
    onComplete();
  }, [onComplete]);

  useEffect(() => {
    if (reducedMotion) {
      dismiss();
      return;
    }

    let completeTimer: number | undefined;
    const exitTimer = window.setTimeout(() => {
      setVisible(false);
      completeTimer = window.setTimeout(() => {
        dismiss();
      }, FADE_MS);
    }, MORPH_MS + HOLD_MS);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter" || e.key === " ") {
        dismiss();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.clearTimeout(exitTimer);
      if (completeTimer !== undefined) {
        window.clearTimeout(completeTimer);
      }
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [dismiss, reducedMotion]);

  if (reducedMotion) return null;

  const letters = [...text];

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          className="fixed inset-0 z-[200] flex items-center justify-center overflow-hidden cursor-pointer"
          onClick={dismiss}
          role="dialog"
          aria-label="HackHub intro animation"
          initial={{ opacity: 1 }}
          exit={{
            opacity: 0,
            transition: {
              duration: FADE_MS / 1000,
              ease: [0.4, 0, 1, 1],
            },
          }}
          style={{
            background:
              "radial-gradient(circle at center, #fff8e7 0%, #ffe9c7 45%, #ffdca8 100%)",
          }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              dismiss();
            }}
            className="absolute bottom-6 right-6 z-20 rounded-full border-2 border-[var(--hackhub-ink)] bg-white/90 px-4 py-1.5 text-xs font-bold text-[var(--hackhub-ink)] shadow-[0_3px_0_var(--hackhub-ink)] transition-transform hover:-translate-y-0.5 active:translate-y-0"
          >
            Skip intro
          </button>
          {/* =========================================================
              BACKGROUND
          ========================================================== */}

          <motion.div
            className="pointer-events-none absolute inset-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.8 }}
            style={{
              background: `
                radial-gradient(
                  circle at 50% 50%,
                  rgba(255,255,255,0.95) 0%,
                  rgba(255,238,202,0.7) 35%,
                  rgba(255,210,150,0.35) 65%,
                  transparent 85%
                )
              `,
            }}
          />

          {/* =========================================================
              GOOEY SVG FILTER
          ========================================================== */}

          <svg
            width="0"
            height="0"
            style={{
              position: "absolute",
              pointerEvents: "none",
            }}
            aria-hidden="true"
          >
            <defs>
              <filter
                id={filterId}
                x="-60%"
                y="-100%"
                width="220%"
                height="300%"
                colorInterpolationFilters="sRGB"
              >
                <feGaussianBlur
                  in="SourceGraphic"
                  stdDeviation="0"
                  result="blur"
                >
                  <animate
                    id={blurAnimId}
                    attributeName="stdDeviation"
                    values="0;0;2;7;12;15;8;3;0;0"
                    keyTimes="0;0.08;0.2;0.36;0.5;0.56;0.62;0.7;0.82;1"
                    dur={`${MORPH_MS}ms`}
                    repeatCount="1"
                    fill="freeze"
                    begin="0s"
                  />
                </feGaussianBlur>

                <feColorMatrix
                  in="blur"
                  mode="matrix"
                  values="
                    1 0 0 0 0
                    0 1 0 0 0
                    0 0 1 0 0
                    0 0 0 22 -10
                  "
                  result="goo"
                />

                <feComposite
                  in="SourceGraphic"
                  in2="goo"
                  operator="atop"
                />
              </filter>
            </defs>
          </svg>

          {/* =========================================================
              700 × 400 CARTOON BOX
          ========================================================== */}

          <motion.div
            className="relative flex items-center justify-center"
            initial={{
              scale: 0.92,
              opacity: 0,
            }}
            animate={{
              scale: 1,
              opacity: 1,
            }}
            transition={{
              duration: 0.65,
              ease: [0.16, 1, 0.3, 1],
            }}
            style={{
              width: "min(700px, 88vw)",
              height: "min(400px, 55vw)",
              minHeight: "280px",

              borderRadius: "42px",

              background:
                "linear-gradient(145deg, #ffffff 0%, #fffaf1 100%)",

              border: "6px solid #1f2937",

              boxShadow: `
                0 18px 0 #1f2937,
                0 28px 45px rgba(0,0,0,0.18),
                inset 0 0 0 3px rgba(255,255,255,0.8)
              `,

              overflow: "hidden",
            }}
          >
            {/* Cartoon corner highlights */}
            <div
              className="absolute left-7 top-6 h-5 w-5 rounded-full"
              style={{
                background: "#ffcf4a",
                boxShadow: "0 3px 0 #1f2937",
              }}
            />

            <div
              className="absolute right-7 top-6 h-4 w-4 rounded-full"
              style={{
                background: "#ff7b7b",
                boxShadow: "0 3px 0 #1f2937",
              }}
            />

            <div
              className="absolute bottom-7 left-8 h-3 w-3 rounded-full"
              style={{
                background: "#72d6ff",
              }}
            />

            {/* =======================================================
                LETTER CONTAINER
            ======================================================== */}

            <div
              className="relative flex items-center justify-center"
              style={{
                filter: `
                  url(#${filterId})
                  drop-shadow(0 5px 0 rgba(31,41,55,0.15))
                  drop-shadow(0 0 12px rgba(255,180,60,0.45))
                `,

                transformOrigin: "center center",

                animation: `
                  ${rawId}-wrap
                  ${MORPH_MS}ms
                  cubic-bezier(0.16,0.84,0.24,1)
                  1
                  both
                `,
              }}
            >
              {letters.map((ch, i) => (
                <span
                  key={`${ch}-${i}`}
                  style={{
                    display: "inline-block",

                    /*
                     * Cartoon font.
                     * Fredoka / Comic-style fallback stack.
                     */
                    fontFamily:
                      "'Fredoka', 'Comic Sans MS', 'Arial Rounded MT Bold', cursive",

                    fontWeight: 800,

                    fontSize: "clamp(2.5rem, 7vw, 4.8rem)",

                    lineHeight: 1,

                    letterSpacing: "-0.055em",

                    color: "#ff6b35",

                    WebkitTextStroke: "3px #1f2937",

                    paintOrder: "stroke fill",

                    whiteSpace: "pre",

                    transformOrigin: "center center",

                    animation: `
                      ${rawId}-letter
                      ${MORPH_MS}ms
                      cubic-bezier(0.16,0.84,0.24,1)
                      1
                      both
                    `,

                    /*
                     * Slightly different delay for every letter.
                     * This creates the individual zoom feeling.
                     */
                    animationDelay: `${i * -55}ms`,
                  }}
                >
                  {ch === " " ? "\u00A0\u00A0" : ch}
                </span>
              ))}
            </div>

            {/* =======================================================
                CARTOON SPEED / SPARK ELEMENTS
            ======================================================== */}

            <motion.div
              className="absolute left-[12%] top-[35%] h-2 w-12 rounded-full"
              style={{
                background: "#1f2937",
              }}
              initial={{ scaleX: 0, opacity: 0 }}
              animate={{
                scaleX: [0, 1, 0],
                opacity: [0, 1, 0],
              }}
              transition={{
                duration: 1.2,
                delay: 0.25,
              }}
            />

            <motion.div
              className="absolute right-[12%] bottom-[35%] h-2 w-10 rounded-full"
              style={{
                background: "#1f2937",
              }}
              initial={{ scaleX: 0, opacity: 0 }}
              animate={{
                scaleX: [0, 1, 0],
                opacity: [0, 1, 0],
              }}
              transition={{
                duration: 1.2,
                delay: 0.4,
              }}
            />

            {/* Small cartoon star */}
            <motion.div
              className="absolute right-[17%] top-[22%] text-3xl"
              initial={{
                scale: 0,
                rotate: -30,
              }}
              animate={{
                scale: [0, 1.2, 1],
                rotate: [-30, 10, 0],
              }}
              transition={{
                duration: 0.8,
                delay: 0.35,
              }}
            >
              ✦
            </motion.div>
          </motion.div>

          {/* =========================================================
              KEYFRAMES
          ========================================================== */}

          <style>{`

            /* -------------------------------------------------------
               WHOLE WORD ZOOM
            -------------------------------------------------------- */

            @keyframes ${rawId}-wrap {

              0% {
                transform: scale(0.82);
              }

              6% {
                transform: scale(0.9);
              }

              18% {
                transform: scale(1.25);
              }

              32% {
                transform: scale(1.75);
              }

              44% {
                transform: scale(2.15);
              }

              52% {
                transform: scale(2.3);
              }

              58% {
                transform: scale(0.78);
              }

              65% {
                transform: scale(1.18);
              }

              72% {
                transform: scale(0.94);
              }

              80% {
                transform: scale(1.05);
              }

              90% {
                transform: scale(0.98);
              }

              100% {
                transform: scale(1);
              }
            }


            /* -------------------------------------------------------
               INDIVIDUAL LETTER ZOOM
            -------------------------------------------------------- */

            @keyframes ${rawId}-letter {

              0% {
                transform:
                  scaleX(1)
                  scaleY(1)
                  translateY(0)
                  rotate(0deg);
              }

              8% {
                transform:
                  scaleX(0.9)
                  scaleY(1.15)
                  translateY(-2px)
                  rotate(-1deg);
              }

              20% {
                transform:
                  scaleX(0.72)
                  scaleY(1.5)
                  translateY(-5px)
                  rotate(-2deg);
              }

              32% {
                transform:
                  scaleX(1.35)
                  scaleY(2.05)
                  translateY(-8px)
                  rotate(2deg);
              }

              44% {
                transform:
                  scaleX(1.8)
                  scaleY(2.65)
                  translateY(-12px)
                  rotate(-2deg);
              }

              52% {
                transform:
                  scaleX(2.05)
                  scaleY(2.9)
                  translateY(-14px)
                  rotate(2deg);
              }

              58% {
                transform:
                  scaleX(1.18)
                  scaleY(1.15)
                  translateY(3px)
                  rotate(0deg);
              }

              64% {
                transform:
                  scaleX(0.92)
                  scaleY(0.92)
                  translateY(0)
                  rotate(-1deg);
              }

              72% {
                transform:
                  scaleX(1.08)
                  scaleY(1.08)
                  translateY(-2px)
                  rotate(1deg);
              }

              82% {
                transform:
                  scaleX(0.97)
                  scaleY(0.97)
                  translateY(1px)
                  rotate(0deg);
              }

              100% {
                transform:
                  scaleX(1)
                  scaleY(1)
                  translateY(0)
                  rotate(0deg);
              }
            }


            /* -------------------------------------------------------
               RESPONSIVE
            -------------------------------------------------------- */

            @media (max-width: 600px) {

              @keyframes ${rawId}-wrap {

                0% {
                  transform: scale(0.82);
                }

                20% {
                  transform: scale(1.15);
                }

                45% {
                  transform: scale(1.45);
                }

                52% {
                  transform: scale(1.55);
                }

                58% {
                  transform: scale(0.78);
                }

                68% {
                  transform: scale(1.1);
                }

                100% {
                  transform: scale(1);
                }
              }

            }

          `}</style>
        </motion.div>
      )}
    </AnimatePresence>
  );
}