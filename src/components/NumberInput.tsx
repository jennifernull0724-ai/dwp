import { useEffect, useState } from 'react';
import { Input } from '@fluentui/react-components';
import type { InputProps } from '@fluentui/react-components';

interface Props extends Omit<InputProps, 'value' | 'onChange' | 'type'> {
  value: number | undefined;
  onChange: (value: number | undefined) => void;
}

/** Keeps what the user typed ("12.") while the parent holds the parsed number. */
export function NumberInput({ value, onChange, ...rest }: Props) {
  const [text, setText] = useState(value == null ? '' : String(value));

  useEffect(() => {
    const parsed = text === '' ? undefined : Number(text);
    if (parsed !== value) setText(value == null ? '' : String(value));
    // Only resync when the parent value changes from outside, not on every keystroke.
  }, [value]);

  return (
    <Input
      {...rest}
      type="number"
      inputMode="decimal"
      value={text}
      onChange={(_, d) => {
        setText(d.value);
        onChange(d.value === '' || Number.isNaN(Number(d.value)) ? undefined : Number(d.value));
      }}
    />
  );
}
