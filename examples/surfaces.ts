import { CATALOG_ID } from '../src/a2ui/catalog';

/** Synthetic producer examples, intentionally independent of any external service. */
function publication(
  id: string,
  name: string,
  description: string,
  tags: string[],
  label: string,
  value: string,
  detail: string,
  items: string[],
) {
  return {
    id,
    name,
    description,
    tags,
    messages: [
      {
        version: '1.0',
        createSurface: {
          surfaceId: id,
          catalogId: CATALOG_ID,
          components: [
            { id: 'root', component: 'Column', children: ['heading', 'overview', 'list'] },
            { id: 'heading', component: 'Heading', text: { '@path': '/heading' } },
            { id: 'overview', component: 'Card', children: ['metric', 'detail'] },
            {
              id: 'metric',
              component: 'Metric',
              label: { '@path': '/label' },
              value: { '@path': '/value' },
            },
            { id: 'detail', component: 'Text', text: { '@path': '/detail' } },
            { id: 'list', component: 'List', items: { '@path': '/items' } },
          ],
          dataModel: { heading: name, label, value, detail, items },
        },
      },
    ],
  };
}
export const demoPublications = [
  publication(
    'reading-list',
    'Reading list',
    'A small collection of articles and books.',
    ['Personal', 'Reading'],
    'In progress',
    '3 titles',
    'A little reading every day adds up.',
    ['The shape of ideas', 'Notes on attention', 'A field guide to curiosity'],
  ),
  publication(
    'garden-notes',
    'Garden notes',
    'Seasonal tasks for a small garden.',
    ['Home'],
    'Next watering',
    'Tomorrow',
    'Check the soil before watering.',
    ['Inspect seedlings', 'Harvest herbs', 'Turn the compost'],
  ),
  publication(
    'project-pulse',
    'Project pulse',
    'A simple view of work in motion.',
    ['Work'],
    'Open tasks',
    '8',
    'Two tasks are ready for review.',
    ['Review the outline', 'Prepare a prototype', 'Share the next milestone'],
  ),
  publication(
    'travel-plan',
    'Weekend itinerary',
    'Ideas for a relaxed weekend away.',
    ['Travel'],
    'Days planned',
    '2',
    'Allow time to explore at your own pace.',
    ['Visit the market', 'Walk by the river', 'Find a local café'],
  ),
  publication(
    'wellbeing',
    'Daily rhythms',
    'A gentle check-in for everyday habits.',
    ['Personal'],
    'Walks this week',
    '4',
    'Small routines make space to recharge.',
    ['Stretch in the morning', 'Take a screen break', 'Plan an early night'],
  ),
];

/** Updates for the first example, consumed by the runnable producer fixtures. */
export const demoDataUpdate = {
  messages: [
    {
      version: '1.0',
      updateDataModel: { surfaceId: demoPublications[0].id, path: '/value', value: '4 titles' },
    },
  ],
};
export const demoStructureUpdate = {
  messages: [
    {
      version: '1.0',
      updateComponents: {
        surfaceId: demoPublications[0].id,
        components: [{ id: 'heading', component: 'Heading', text: 'Reading list updated' }],
      },
    },
  ],
};
