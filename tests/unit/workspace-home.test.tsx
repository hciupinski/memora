// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Workspace } from '../../src/components/workspace';

const open = vi.fn();
const setQuery = vi.fn();
vi.mock('../../src/client/use-workspace', () => ({
  useWorkspace: () => ({
    auth: 'ready',
    surfaces: [
      {
        id: 'one',
        name: 'Reading',
        description: 'Books',
        tags: [],
        pinned: true,
        updatedAt: '2026-01-01',
      },
      {
        id: 'two',
        name: 'Notes',
        description: 'Ideas',
        tags: [],
        pinned: false,
        updatedAt: '2026-01-02',
      },
    ],
    tab: 'home',
    query: '',
    tag: 'All',
    online: true,
    syncedAt: null,
    error: '',
    notice: '',
    theme: 'light',
    allTags: [],
    filtered: [],
    open,
    setQuery,
    go: vi.fn(),
    reconcile: vi.fn(),
  }),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it('shows pinned and all channels with a working home search and open action', () => {
  render(<Workspace />);
  expect(screen.getByRole('heading', { name: 'Pinned channels' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'All channels' })).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search channels' }), {
    target: { value: 'book' },
  });
  expect(setQuery).toHaveBeenCalledWith('book');
  const pinned = screen.getByRole('region', { name: 'Pinned channels' });
  fireEvent.click(within(pinned).getByRole('button', { name: /Reading/ }));
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: 'one' }));
});

it('filters channels by tag and shows a helpful empty result', async () => {
  const { ChannelHome } = await import('../../src/components/workspace-surfaces');
  const surface = {
    id: 'one',
    name: 'Reading',
    description: 'Books',
    tags: ['Research'],
    pinned: false,
    updatedAt: '2026-01-01',
    createdAt: '2026-01-01',
    protocolVersion: '1.0' as const,
    catalogVersion: '1.0.0' as const,
    catalogId: 'test',
    components: [],
    dataModel: {},
    producerId: 'test',
    revision: 1,
  };
  const { rerender } = render(
    <ChannelHome surfaces={[surface]} query="research" onQuery={() => {}} onOpen={() => {}} />,
  );
  expect(screen.getByRole('button', { name: /Reading/ })).toBeTruthy();
  rerender(
    <ChannelHome surfaces={[surface]} query="missing" onQuery={() => {}} onOpen={() => {}} />,
  );
  expect(screen.getByText('No channels found.')).toBeTruthy();
});
