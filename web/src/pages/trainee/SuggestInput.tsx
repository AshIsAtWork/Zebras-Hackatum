import { useEffect, useId, useState } from 'react';
import { request } from './common';

type Option = { label: string; code: string };

export function SuggestInput({ label, value, onChange, onSelect, kind, disabled, tests = [] }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onSelect?: (option: Option) => void;
  kind: 'symptom' | 'disease' | 'test';
  disabled?: boolean;
  tests?: string[];
}) {
  const id = useId();
  const [results, setResults] = useState<Option[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  useEffect(() => {
    if (kind === 'test' || value.trim().length < 2 || disabled) { setResults([]); return; }
    let active = true;
    const query = encodeURIComponent(value.trim());
    const timer = setTimeout(async () => {
      try {
        const matches = kind === 'disease'
          ? (await request<{ diseaseId: string; name: string }[]>(`/api/knowledge/diseases?q=${query}`)).map(x => ({ label: x.name, code: x.diseaseId }))
          : (await request<{ hpoId: string; label: string }[]>(`/api/knowledge/hpo/search?q=${query}`)).map(x => ({ label: x.label, code: x.hpoId }));
        if (active) setResults(matches.slice(0, 8));
      } catch { if (active) setResults([]); }
    }, 180);
    return () => { active = false; clearTimeout(timer); };
  }, [disabled, kind, value]);
  const options = kind === 'test'
    ? [...new Set(tests)].filter(test => test.toLowerCase().includes(value.trim().toLowerCase())).slice(0, 12).map(label => ({ label, code: label }))
    : results;
  const visible = open && options.length > 0;
  function select(option: Option) {
    onChange(option.label);
    onSelect?.(option);
    setOpen(false);
    setActive(-1);
  }
  return <div className="tr-field">
    <label htmlFor={`${id}-input`}>{label}</label>
    <input id={`${id}-input`} role="combobox" aria-autocomplete="list" aria-expanded={visible} aria-controls={visible ? id : undefined}
      aria-activedescendant={visible && active >= 0 && options[active] ? `${id}-${active}` : undefined}
      value={value} disabled={disabled} maxLength={500} placeholder={kind === 'symptom' ? 'e.g. coughing up blood' : undefined}
      onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
      onKeyDown={event => {
        if (event.key === 'Escape') { setOpen(false); setActive(-1); }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          if (!options.length) return;
          event.preventDefault();
          setOpen(true);
          setActive(index => event.key === 'ArrowDown' ? (index + 1) % options.length : (index <= 0 ? options.length - 1 : index - 1));
        }
        if (event.key === 'Enter' && visible && active >= 0 && options[active]) {
          event.preventDefault();
          select(options[active]);
        }
      }}
      onChange={event => {
        onChange(event.target.value);
        setOpen(true);
        setResults([]);
        setActive(-1);
      }} />
    {visible && <ul className="tr-list" id={id} role="listbox" aria-label={`${label} suggestions`}>
      {options.map((option, index) => <li key={option.code} id={`${id}-${index}`} role="option" aria-selected={active === index}
        onPointerDown={event => event.preventDefault()} onClick={() => select(option)} className={active === index ? 'tr-confirmation' : undefined}>
        {option.label}
      </li>)}
    </ul>}
  </div>;
}
