// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { SurfaceRenderer } from '../../src/components/surface-renderer';
import { CATALOG_ID } from '../../src/a2ui/catalog';
import type { SurfaceSnapshot } from '../../src/core/types';
afterEach(cleanup);
const snapshot: SurfaceSnapshot = {
  id: 'demo',
  name: 'Demo',
  description: '',
  tags: [],
  pinned: false,
  protocolVersion: '1.0',
  catalogVersion: '1.0.0',
  revision: 1,
  producerId: 'test',
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
  catalogId: CATALOG_ID,
  components: [
    { id: 'root', component: 'Card', children: ['text', 'button'] },
    { id: 'text', component: 'Text', text: { '@path': '/title' } },
    { id: 'button', component: 'Button', label: 'Acknowledge' },
  ],
  dataModel: { title: '<safe>' },
};
it('renders a nested bound shadcn card as text and local button feedback', () => {
  render(<SurfaceRenderer surface={snapshot} />);
  expect(screen.getByText('<safe>')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Acknowledge' }));
  expect(screen.getByRole('status').textContent).toContain('Acknowledge');
});
it.each(['LineChart', 'BarChart', 'PieChart'])(
  'renders %s with an accessible data table',
  (kind) => {
    const chart: SurfaceSnapshot = {
      ...snapshot,
      components: [
        {
          id: 'root',
          component: kind,
          title: 'Trends',
          points: [
            { label: 'A', value: 4 },
            { label: 'B', value: 7 },
          ],
        },
      ],
    };
    const { container } = render(<SurfaceRenderer surface={chart} />);
    expect(screen.getByRole('table', { name: 'Trends data' })).toBeTruthy();
    expect(
      container.querySelector(`.recharts-${kind.replace('Chart', '').toLowerCase()}`),
    ).toBeTruthy();
  },
);
it('renders all discovery examples without a validation error', async () => {
  const { componentDefinitions } = await import('../../src/a2ui/catalog');
  for (const [component, definition] of Object.entries(componentDefinitions)) {
    const { unmount, queryByRole } = render(
      <SurfaceRenderer
        surface={{ ...snapshot, components: [{ id: 'root', component, ...definition.example }] }}
      />,
    );
    expect(queryByRole('alert'), component).toBeNull();
    unmount();
  }
});
it('retains local control edits across unrelated updates and resets on bound or surface changes', () => {
  const controls: SurfaceSnapshot = {
    ...snapshot,
    components: [
      { id: 'root', component: 'Column', children: ['input', 'check', 'select'] },
      { id: 'input', component: 'Input', label: 'Text', value: { '@path': '/text' } },
      { id: 'check', component: 'Checkbox', label: 'Check', checked: { '@path': '/checked' } },
      {
        id: 'select',
        component: 'Select',
        label: 'Choice',
        value: { '@path': '/choice' },
        options: ['one', 'two', 'three'],
      },
    ],
    dataModel: { text: 'one', checked: false, choice: 'one' },
  };
  const { rerender } = render(<SurfaceRenderer surface={controls} />);
  const text = () => screen.getByLabelText('Text') as HTMLInputElement;
  const check = () => screen.getByLabelText('Check') as HTMLInputElement;
  const select = () => screen.getByLabelText('Choice') as HTMLSelectElement;
  fireEvent.change(text(), { target: { value: 'local' } });
  fireEvent.click(check());
  fireEvent.change(select(), { target: { value: 'two' } });
  rerender(<SurfaceRenderer surface={{ ...controls, revision: 2 }} />);
  expect([text().value, check().checked, select().value]).toEqual(['local', true, 'two']);
  fireEvent.click(check());
  rerender(
    <SurfaceRenderer
      surface={{
        ...controls,
        revision: 3,
        dataModel: { text: 'server', checked: true, choice: 'three' },
      }}
    />,
  );
  expect([text().value, check().checked, select().value]).toEqual(['server', true, 'three']);
  fireEvent.change(text(), { target: { value: 'second local' } });
  fireEvent.click(check());
  fireEvent.change(select(), { target: { value: 'two' } });
  rerender(<SurfaceRenderer surface={{ ...controls, id: 'other', revision: 1 }} />);
  expect([text().value, check().checked, select().value]).toEqual(['one', false, 'one']);
});
