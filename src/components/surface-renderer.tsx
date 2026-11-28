'use client';
import React, { useState } from 'react';
import type { Component, SurfaceSnapshot } from '../core/types';
import { resolveBinding, validateSnapshot } from '../a2ui/adapter';
import { Card } from './ui/card';
import { Button } from './ui/button';
import { LineChart, Line, BarChart, Bar, PieChart, Pie, XAxis, YAxis, Cell } from 'recharts';

/** Renders only validated catalog definitions; interaction state stays in this browser. */
export function SurfaceRenderer({ surface }: { surface: SurfaceSnapshot }) {
  const [status, setStatus] = useState('');
  let safe: SurfaceSnapshot;
  try {
    safe = validateSnapshot(surface);
  } catch {
    return <p role="alert">This surface could not be displayed.</p>;
  }
  const byId = new Map(safe.components.map((c) => [c.id, c]));
  const render = (id: string): React.ReactNode => {
    const c = byId.get(id)!;
    const value = (key: string) => resolveBinding(c[key], safe.dataModel);
    const text = (key: string) => (value(key) ?? '') as string;
    const children = () =>
      ((c.children ?? []) as string[]).map((child) => (
        <React.Fragment key={child}>{render(child)}</React.Fragment>
      ));
    const items = (key: string) => value(key) as string[];
    switch (c.component) {
      case 'Column':
        return <div className="flex flex-col gap-4">{children()}</div>;
      case 'Row':
        return <div className="flex flex-wrap items-start gap-4">{children()}</div>;
      case 'Grid':
        return (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{children()}</div>
        );
      case 'Card':
        return (
          <Card className="space-y-4 p-5">
            {c.title && <h3 className="font-semibold">{text('title')}</h3>}
            {children()}
          </Card>
        );
      case 'Separator':
        return <hr className="border-border" />;
      case 'Text':
        return <p className="whitespace-pre-wrap text-sm leading-relaxed">{text('text')}</p>;
      case 'Heading':
        return <h2 className="text-xl font-semibold tracking-tight">{text('text')}</h2>;
      case 'Badge':
        return (
          <span className="inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium">
            {text('text')}
          </span>
        );
      case 'Alert':
        return (
          <div role="note" className="rounded-lg border bg-muted p-4">
            <strong>{text('title')}</strong>
            <p>{text('text')}</p>
          </div>
        );
      case 'Metric':
        return (
          <div>
            <p className="text-sm text-muted-foreground">{text('label')}</p>
            <p className="text-3xl font-semibold tracking-tight">{text('value')}</p>
            {c.detail && <p className="text-sm text-muted-foreground">{text('detail')}</p>}
          </div>
        );
      case 'Progress':
        return (
          <label className="block space-y-2 text-sm">
            <span>{text('label')}</span>
            <progress
              className="block w-full accent-primary"
              max={100}
              value={value('value') as number}
            />
          </label>
        );
      case 'KeyValue':
        return (
          <div className="flex justify-between gap-4 border-b py-2 text-sm">
            <span className="text-muted-foreground">{text('label')}</span>
            <span>{text('value')}</span>
          </div>
        );
      case 'List':
        return (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {items('items').map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        );
      case 'Timeline':
        return (
          <ol className="space-y-3 border-l pl-4 text-sm">
            {items('items').map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ol>
        );
      case 'DataTable':
        return (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  {items('columns').map((col, i) => (
                    <th className="border-b p-2" key={i}>
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(value('rows') as string[][]).map((row, i) => (
                  <tr key={i}>
                    {row.map((cell, j) => (
                      <td className="border-b p-2" key={j}>
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case 'LineChart':
      case 'BarChart':
      case 'PieChart':
        return (
          <Chart
            component={c}
            title={text('title')}
            points={value('points') as { label: string; value: number }[]}
          />
        );
      case 'Button':
        return (
          <Button onClick={() => setStatus(`${text('label')} selected`)}>{text('label')}</Button>
        );
      case 'Checkbox':
        return (
          <LocalCheckbox
            key={`${safe.id}:${id}:${String(value('checked'))}`}
            label={text('label')}
            initial={Boolean(value('checked'))}
          />
        );
      case 'Input':
        return (
          <LocalInput
            key={`${safe.id}:${id}:${JSON.stringify(value('value'))}`}
            label={text('label')}
            initial={text('value')}
            placeholder={text('placeholder')}
          />
        );
      case 'Select':
        return (
          <LocalSelect
            key={`${safe.id}:${id}:${JSON.stringify(value('value'))}`}
            label={text('label')}
            initial={text('value')}
            options={items('options')}
          />
        );
      default:
        return null;
    }
  };
  return (
    <div className="space-y-4">
      {render('root')}
      <p className="sr-only" role="status">
        {status}
      </p>
    </div>
  );
}
function LocalCheckbox({ label, initial }: { label: string; initial: boolean }) {
  const [checked, setChecked] = useState(initial);
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => setChecked(event.target.checked)}
      />
      {label}
    </label>
  );
}
function LocalInput({
  label,
  initial,
  placeholder,
}: {
  label: string;
  initial: string;
  placeholder: string;
}) {
  const [value, setValue] = useState(initial);
  return (
    <label className="block space-y-2 text-sm">
      <span>{label}</span>
      <input
        className="block min-h-10 w-full rounded-md border bg-background px-3"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder={placeholder}
      />
    </label>
  );
}
function LocalSelect({
  label,
  initial,
  options,
}: {
  label: string;
  initial: string;
  options: string[];
}) {
  const [value, setValue] = useState(initial);
  return (
    <label className="block space-y-2 text-sm">
      <span>{label}</span>
      <select
        className="block min-h-10 w-full rounded-md border bg-background px-3"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      >
        {options.map((option, i) => (
          <option key={i} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}
function Chart({
  component,
  title,
  points,
}: {
  component: Component;
  title: string;
  points: { label: string; value: number }[];
}) {
  const label = title || component.component;
  const chart =
    component.component === 'LineChart' ? (
      <LineChart width={560} height={200} data={points}>
        <XAxis dataKey="label" />
        <YAxis />
        <Line type="monotone" dataKey="value" stroke="var(--primary)" isAnimationActive={false} />
      </LineChart>
    ) : component.component === 'BarChart' ? (
      <BarChart width={560} height={200} data={points}>
        <XAxis dataKey="label" />
        <YAxis />
        <Bar dataKey="value" fill="var(--primary)" isAnimationActive={false} />
      </BarChart>
    ) : (
      <PieChart width={560} height={200}>
        <Pie
          data={points}
          dataKey="value"
          nameKey="label"
          outerRadius={80}
          isAnimationActive={false}
        >
          {points.map((_, i) => (
            <Cell key={i} fill={`var(--chart-${(i % 5) + 1}, var(--primary))`} />
          ))}
        </Pie>
      </PieChart>
    );
  return (
    <figure className="space-y-3">
      <figcaption className="text-sm font-medium">{label}</figcaption>
      <div aria-hidden="true" className="max-w-full overflow-x-auto">
        {chart}
      </div>
      <table aria-label={`${label} data`} className="w-full text-left text-xs">
        <thead>
          <tr>
            <th>Label</th>
            <th>Value</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p, i) => (
            <tr key={i}>
              <td>{p.label}</td>
              <td>{p.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
