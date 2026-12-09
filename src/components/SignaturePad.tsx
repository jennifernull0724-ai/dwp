import { useEffect, useRef } from 'react';
import { Button } from '@fluentui/react-components';

const W = 600;
const H = 200;

/** A finger or mouse signature box. The result is stored as a small PNG with the report. */
export function SignaturePad({ value, onChange }: { value?: string; onChange: (png?: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  useEffect(() => {
    const c = ref.current!;
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, W, H);
    if (value) {
      const img = new Image();
      img.onload = () => g.drawImage(img, 0, 0, W, H);
      img.src = value;
    }
    // Only redraw from the saved value when it is replaced from outside (loading a saved draft or clearing).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value === undefined]);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };

  return (
    <div className="stack" style={{ gap: 8 }}>
      <canvas
        ref={ref}
        width={W}
        height={H}
        aria-label="Customer signature"
        style={{ width: '100%', aspectRatio: `${W} / ${H}`, border: '2px dashed #9a9a9a', borderRadius: 8, background: '#fff', touchAction: 'none' }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drawing.current = true;
          const g = ref.current!.getContext('2d')!;
          const p = point(e);
          g.lineWidth = 3;
          g.lineCap = 'round';
          g.strokeStyle = '#111';
          g.beginPath();
          g.moveTo(p.x, p.y);
          g.lineTo(p.x + 0.1, p.y + 0.1);
          g.stroke();
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const g = ref.current!.getContext('2d')!;
          const p = point(e);
          g.lineTo(p.x, p.y);
          g.stroke();
        }}
        onPointerUp={() => {
          if (!drawing.current) return;
          drawing.current = false;
          onChange(ref.current!.toDataURL('image/png'));
        }}
      />
      <div className="row between">
        <span className="muted small">{value ? 'Signed' : 'Sign above with a finger or stylus'}</span>
        <Button size="small" onClick={() => onChange(undefined)} disabled={!value}>
          Clear signature
        </Button>
      </div>
    </div>
  );
}
