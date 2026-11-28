/** Memora's reviewed subset of the A2UI 1.0 catalog. */
export const CATALOG_ID = 'urn:memora:catalog:1.0.0';
export const PROTOCOL_VERSION = '1.0' as const;
export const LIMITS = {
  messages: 100,
  bytes: 262144,
  components: 200,
  depth: 24,
  nodes: 10000,
  renderNodes: 10000,
  renderTextBytes: 262144,
  array: 500,
  keys: 5000,
  string: 10000,
} as const;
type Schema = Record<string, unknown>;
const string: Schema = { type: 'string', maxLength: LIMITS.string };
const number: Schema = { type: 'number' };
const boolean: Schema = { type: 'boolean' };
const strings: Schema = { type: 'array', maxItems: 100, items: string };
const binding: Schema = {
  type: 'object',
  properties: { '@path': { type: 'string', maxLength: 512 } },
  required: ['@path'],
  additionalProperties: false,
};
const dynamic = (s: Schema): Schema => ({ oneOf: [s, binding] });
const childList: Schema = {
  type: 'array',
  maxItems: 100,
  uniqueItems: true,
  items: { type: 'string', maxLength: 128 },
};
const rows: Schema = {
  type: 'array',
  maxItems: 100,
  items: { type: 'array', maxItems: 20, items: string },
};
const points: Schema = {
  type: 'array',
  maxItems: 100,
  items: {
    type: 'object',
    properties: { label: string, value: number },
    required: ['label', 'value'],
    additionalProperties: false,
  },
};
const piePoints: Schema = {
  type: 'array',
  maxItems: 100,
  items: {
    type: 'object',
    properties: { label: string, value: { type: 'number', minimum: 0 } },
    required: ['label', 'value'],
    additionalProperties: false,
  },
};
const exampleValue = (schema: Schema): unknown => {
  if (Array.isArray(schema.oneOf)) return exampleValue(schema.oneOf[0] as Schema);
  if (schema.type === 'string') return 'Example';
  if (schema.type === 'number') return 1;
  if (schema.type === 'boolean') return false;
  if (schema.type === 'array') return [];
  return {};
};
const def = (description: string, properties: Record<string, Schema>, required: string[] = []) => ({
  description,
  properties,
  required,
  example: Object.fromEntries(required.map((key) => [key, exampleValue(properties[key])])),
  defaults: {},
  accessibility: 'Uses semantic HTML; interactive controls have visible labels.',
});
export const componentDefinitions = {
  Column: def('Vertical stack', { children: childList }),
  Row: def('Wrapping horizontal stack', { children: childList }),
  Grid: def('Responsive grid', { children: childList }),
  Card: def('Grouped content', { children: childList, title: dynamic(string) }),
  Separator: def('Visual separator', {}),
  Text: def('Paragraph', { text: dynamic(string) }, ['text']),
  Heading: def('Section heading', { text: dynamic(string) }, ['text']),
  Badge: def('Short status label', { text: dynamic(string) }, ['text']),
  Alert: def('Important message', { title: dynamic(string), text: dynamic(string) }, ['text']),
  Metric: def(
    'A labelled value',
    { label: dynamic(string), value: dynamic(string), detail: dynamic(string) },
    ['label', 'value'],
  ),
  Progress: def(
    'Progress from 0 to 100',
    { label: dynamic(string), value: dynamic({ type: 'number', minimum: 0, maximum: 100 }) },
    ['value'],
  ),
  KeyValue: def('Label and value', { label: dynamic(string), value: dynamic(string) }, [
    'label',
    'value',
  ]),
  List: def('Simple list', { items: dynamic(strings) }, ['items']),
  DataTable: def('Text table', { columns: dynamic(strings), rows: dynamic(rows) }, [
    'columns',
    'rows',
  ]),
  LineChart: def('Series as a line chart', { title: dynamic(string), points: dynamic(points) }, [
    'points',
  ]),
  BarChart: def('Series as bars', { title: dynamic(string), points: dynamic(points) }, ['points']),
  PieChart: def('Series as proportions', { title: dynamic(string), points: dynamic(piePoints) }, [
    'points',
  ]),
  Timeline: def('Ordered events', { items: dynamic(strings) }, ['items']),
  Button: def('Local feedback button', { label: dynamic(string) }, ['label']),
  Checkbox: def('Local checkbox', { label: dynamic(string), checked: dynamic(boolean) }, ['label']),
  Input: def(
    'Local text input',
    { label: dynamic(string), value: dynamic(string), placeholder: dynamic(string) },
    ['label'],
  ),
  Select: def(
    'Local selection',
    { label: dynamic(string), options: dynamic(strings), value: dynamic(string) },
    ['label', 'options'],
  ),
} as const;
export type ComponentName = keyof typeof componentDefinitions;
const variants = Object.entries(componentDefinitions).map(([name, d]) => ({
  type: 'object',
  properties: { component: { const: name }, ...d.properties },
  required: ['component', ...d.required],
}));
/** Schema is both the discovery contract and the validator's trusted catalog. */
export const catalogSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://a2ui.org/specification/v1_0/catalog.json',
  title: 'Memora catalog 1.0.0',
  description:
    'A2UI 1.0 subset. Static child lists and absolute JSON Pointer bindings only; no templates, functions, actions, URL properties or catalog overrides. Dense array creation and appending are supported; sparse arrays and deleting array elements are unsupported.',
  $defs: { anyComponent: { oneOf: variants }, anyFunction: { not: {} } },
};
