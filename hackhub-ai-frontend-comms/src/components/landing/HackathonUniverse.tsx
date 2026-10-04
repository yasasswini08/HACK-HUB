import React, { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

interface HackathonUniverseProps {
  className?: string;
  intensity?: number;
}

export function HackathonUniverse({
  className,
  intensity = 1,
}: HackathonUniverseProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animationFrameId: number;
    const isReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    let width = 0;
    let height = 0;
    let mouseX = 0.5;
    let mouseY = 0.5;
    let targetMouseX = 0.5;
    let targetMouseY = 0.5;
    
    // Resize handler
    const handleResize = () => {
      const dpr = window.devicePixelRatio || 1;
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.scale(dpr, dpr);
    };
    handleResize();
    window.addEventListener("resize", handleResize);

    // Mouse handler
    let mouseTimeout: ReturnType<typeof setTimeout>;
    const handleMouseMove = (e: MouseEvent) => {
      if (mouseTimeout) return;
      mouseTimeout = setTimeout(() => {
        targetMouseX = e.clientX / width;
        targetMouseY = e.clientY / height;
        mouseTimeout = undefined as any;
      }, 16);
    };
    window.addEventListener("mousemove", handleMouseMove);

    // Warm cartoon blobs — soft peach/cream/light-orange
    const numAtmosphere = 4;
    const atmosphere = Array.from({ length: numAtmosphere }).map(() => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 200 + Math.random() * 300,
      vx: (Math.random() - 0.5) * 0.2 * intensity,
      vy: (Math.random() - 0.5) * 0.2 * intensity,
      color:
        Math.random() > 0.6
          ? `rgba(255, 220, 168, ${0.12 * intensity})`   // soft peach
          : Math.random() > 0.3
          ? `rgba(255, 233, 199, ${0.10 * intensity})`   // cream
          : `rgba(255, 138, 92, ${0.06 * intensity})`,    // light orange
    }));

    // Symbols in ink color at low opacity
    const symbolsList = ["✦", "·", "</>", "{ }", "{team}", "<code>"];
    const numSymbols = 20;
    const symbols = Array.from({ length: numSymbols }).map(() => ({
      text: symbolsList[Math.floor(Math.random() * symbolsList.length)],
      x: Math.random() * width,
      y: Math.random() * height,
      size: 8 + Math.random() * 8,
      opacity: (0.08 + Math.random() * 0.07) * intensity, // 0.08–0.15 range
      vx: (Math.random() - 0.5) * 0.3 * intensity,
      vy: (Math.random() - 0.5) * 0.3 * intensity,
      depth: 0.5 + Math.random(),
    }));

    // Nodes in orange/yellow/blue/green at 0.1 opacity
    const nodeColors = [
      "rgba(255, 107, 53,",   // orange
      "rgba(255, 207, 74,",   // yellow
      "rgba(114, 214, 255,",  // blue
      "rgba(184, 232, 193,",  // green
    ];
    const numNodes = 12;
    const nodes = Array.from({ length: numNodes }).map(() => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.5 * intensity,
      vy: (Math.random() - 0.5) * 0.5 * intensity,
      depth: 0.5 + Math.random(),
      colorBase: nodeColors[Math.floor(Math.random() * nodeColors.length)],
    }));

    const codeString = "const idea = buildSomethingAmazing()";
    let codeIndex = 0;
    let lastCodeTime = performance.now();
    let isCodeHolding = false;
    let showCursor = true;
    let lastCursorTime = performance.now();

    const render = (time: number) => {
      ctx.clearRect(0, 0, width, height);

      // Smooth mouse
      mouseX += (targetMouseX - mouseX) * 0.05;
      mouseY += (targetMouseY - mouseY) * 0.05;

      const mOffsetX = (mouseX - 0.5) * 2;
      const mOffsetY = (mouseY - 0.5) * 2;

      // Draw Atmosphere — warm blobs
      atmosphere.forEach((blob) => {
        if (!isReducedMotion) {
          blob.x += blob.vx;
          blob.y += blob.vy;
          if (blob.x < -blob.r) blob.x = width + blob.r;
          if (blob.x > width + blob.r) blob.x = -blob.r;
          if (blob.y < -blob.r) blob.y = height + blob.r;
          if (blob.y > height + blob.r) blob.y = -blob.r;
        }

        const parallaxX = blob.x - mOffsetX * 3;
        const parallaxY = blob.y - mOffsetY * 3;

        const gradient = ctx.createRadialGradient(
          parallaxX,
          parallaxY,
          0,
          parallaxX,
          parallaxY,
          blob.r
        );
        gradient.addColorStop(0, blob.color);
        gradient.addColorStop(1, "rgba(255,248,231,0)"); // fade to cream
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(parallaxX, parallaxY, blob.r, 0, Math.PI * 2);
        ctx.fill();
      });

      // Draw Symbols in ink
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      symbols.forEach((sym) => {
        if (!isReducedMotion) {
          sym.x += sym.vx;
          sym.y += sym.vy;
          if (sym.x < -20) sym.x = width + 20;
          if (sym.x > width + 20) sym.x = -20;
          if (sym.y < -20) sym.y = height + 20;
          if (sym.y > height + 20) sym.y = -20;
        }

        const parallaxX = sym.x - mOffsetX * 15 * sym.depth;
        const parallaxY = sym.y - mOffsetY * 15 * sym.depth;

        ctx.font = `${sym.size}px var(--font-sans)`;
        ctx.fillStyle = `rgba(31, 41, 55, ${sym.opacity})`; // #1F2937 at low opacity
        ctx.fillText(sym.text, parallaxX, parallaxY);
      });

      // Draw Nodes and Connections
      nodes.forEach((node) => {
        if (!isReducedMotion) {
          node.x += node.vx;
          node.y += node.vy;
          if (node.x < 0) node.x = width;
          if (node.x > width) node.x = 0;
          if (node.y < 0) node.y = height;
          if (node.y > height) node.y = 0;
        }
      });

      nodes.forEach((n1, i) => {
        const px1 = n1.x - mOffsetX * 8 * n1.depth;
        const py1 = n1.y - mOffsetY * 8 * n1.depth;

        // Draw node in its color at 0.1 opacity
        ctx.beginPath();
        ctx.arc(px1, py1, 3, 0, Math.PI * 2);
        ctx.fillStyle = `${n1.colorBase} ${0.1 * intensity})`;
        ctx.fill();

        for (let j = i + 1; j < nodes.length; j++) {
          const n2 = nodes[j];
          const px2 = n2.x - mOffsetX * 8 * n2.depth;
          const py2 = n2.y - mOffsetY * 8 * n2.depth;
          const dx = px1 - px2;
          const dy = py1 - py2;
          const dist = Math.sqrt(dx * dx + dy * dy);

          if (dist < 200) {
            ctx.beginPath();
            ctx.moveTo(px1, py1);
            ctx.lineTo(px2, py2);
            ctx.strokeStyle = `rgba(31, 41, 55, ${
              (1 - dist / 200) * 0.06 * intensity
            })`;
            ctx.lineWidth = 0.5;
            ctx.stroke();
          }
        }
      });

      // Draw Code Fragment in ink at 0.08 opacity
      if (!isReducedMotion) {
        if (time - lastCursorTime > 500) {
          showCursor = !showCursor;
          lastCursorTime = time;
        }

        if (!isCodeHolding && time - lastCodeTime > 100) {
          codeIndex++;
          lastCodeTime = time;
          if (codeIndex >= codeString.length) {
            isCodeHolding = true;
            lastCodeTime = time;
          }
        } else if (isCodeHolding && time - lastCodeTime > 3000) {
          isCodeHolding = false;
          codeIndex = 0;
          lastCodeTime = time;
        }
      }

      const displayCode = codeString.substring(0, codeIndex) + (showCursor ? "|" : "");
      ctx.font = "14px var(--font-mono)";
      ctx.textAlign = "right";
      ctx.textBaseline = "bottom";
      ctx.fillStyle = `rgba(31, 41, 55, ${0.08 * intensity})`; // ink at 0.08
      ctx.fillText(displayCode, width - 40, height - 40);

      if (!isReducedMotion) {
        animationFrameId = requestAnimationFrame(render);
      }
    };

    if (isReducedMotion) {
      render(0);
    } else {
      animationFrameId = requestAnimationFrame(render);
    }

    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("mousemove", handleMouseMove);
      if (mouseTimeout) clearTimeout(mouseTimeout);
      if (animationFrameId) cancelAnimationFrame(animationFrameId);
    };
  }, [intensity]);

  return (
    <div
      className={cn(
        "absolute inset-0 z-0 overflow-hidden pointer-events-none",
        "will-change-transform",
        className
      )}
    >
      <canvas
        ref={canvasRef}
        className="block w-full h-full"
        style={{
          background: "#FFF8E7",
        }}
      />
    </div>
  );
}
