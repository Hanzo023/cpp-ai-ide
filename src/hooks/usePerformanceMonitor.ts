import { useState, useEffect, useRef } from 'react';

interface PerformanceMetrics {
  fps: number;
  isPerformanceMode: boolean;
  setManualPerformanceMode: (enabled: boolean) => void;
}

export function usePerformanceMonitor(thresholdFps = 48): PerformanceMetrics {
  const [fps, setFps] = useState<number>(60);
  const [isPerformanceMode, setIsPerformanceMode] = useState<boolean>(false);
  const frameCount = useRef<number>(0);
  const lastTime = useRef<number>(performance.now());
  const lowFpsCounter = useRef<number>(0);

  useEffect(() => {
    let animId: number;

    const measure = (now: number) => {
      frameCount.current++;
      const delta = now - lastTime.current;

      if (delta >= 1000) {
        const currentFps = Math.round((frameCount.current * 1000) / delta);
        setFps(currentFps);

        // If FPS dips below threshold consistently (3 seconds in a row), enable performance mode
        if (currentFps < thresholdFps) {
          lowFpsCounter.current++;
          if (lowFpsCounter.current >= 3) {
            setIsPerformanceMode(true);
          }
        } else {
          lowFpsCounter.current = 0;
        }

        frameCount.current = 0;
        lastTime.current = now;
      }

      animId = requestAnimationFrame(measure);
    };

    animId = requestAnimationFrame(measure);

    return () => {
      cancelAnimationFrame(animId);
    };
  }, [thresholdFps]);

  const setManualPerformanceMode = (enabled: boolean) => {
    setIsPerformanceMode(enabled);
  };

  return { fps, isPerformanceMode, setManualPerformanceMode };
}
