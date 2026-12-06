import { useEffect, useRef } from 'react';
import { useMotionValueEvent, useSpring } from 'motion/react';

// Draws one frame of a pre-rendered image sequence onto a canvas, picked
// by a 0-1 progress MotionValue. Used instead of seeking a <video>:
// video seeking is only frame-accurate and instant at keyframes and
// varies a lot between browsers, whereas every image here is decoded up
// front, so scrubbing forwards and backwards is equally smooth.
function ScrubbedFrames({ frames, progress, label, className }) {
  const canvasRef = useRef(null);
  const imagesRef = useRef([]);
  const currentIndexRef = useRef(0);

  const reduceMotion =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // A light spring between scroll and frame, so a coarse mouse-wheel step
  // still plays through the in-between frames instead of jumping.
  const smoothed = useSpring(progress, { stiffness: 220, damping: 40, restDelta: 0.0005 });
  const source = reduceMotion ? progress : smoothed;

  const draw = (index) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const images = imagesRef.current;
    // Nearest frame that has finished loading, so an early fast scroll
    // still shows something sensible while the rest stream in.
    let img = null;
    for (let d = 0; d < images.length && !img; d++) {
      const a = images[index - d];
      const b = images[index + d];
      if (a?.complete && a.naturalWidth) img = a;
      else if (b?.complete && b.naturalWidth) img = b;
    }
    if (!img) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // contain-fit
    const scale = Math.min(canvas.width / img.naturalWidth, canvas.height / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    ctx.drawImage(img, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
  };

  const indexFor = (p) => Math.round(Math.min(1, Math.max(0, p)) * (frames.length - 1));

  useMotionValueEvent(source, 'change', (p) => {
    const index = indexFor(p);
    if (index === currentIndexRef.current) return;
    currentIndexRef.current = index;
    draw(index);
  });

  // Preload every frame; redraw whenever the frame currently wanted (or a
  // closer stand-in for it) arrives.
  useEffect(() => {
    let cancelled = false;
    imagesRef.current = frames.map((src) => {
      const img = new Image();
      img.decoding = 'async';
      img.src = src;
      img.onload = () => {
        if (!cancelled) draw(currentIndexRef.current);
      };
      return img;
    });
    currentIndexRef.current = indexFor(source.get());
    return () => {
      cancelled = true;
      imagesRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frames]);

  // Keep the backing store matched to the displayed size × DPR so frames
  // stay sharp on retina screens.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      draw(currentIndexRef.current);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      role="img"
      aria-label={label}
      style={{ width: '100%', height: '100%', display: 'block' }}
    />
  );
}

export default ScrubbedFrames;
