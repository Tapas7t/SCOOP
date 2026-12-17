import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import AnimatedList from './AnimatedList';
import CountUp from './CountUp';
import ShinyText from './ShinyText';
import SpotlightCard from './SpotlightCard';

// The test setup reports reduced motion and puts every element on screen, as a user with
// "reduce motion" switched on would see the page: final values at once, no sweeps.
describe('React Bits components', () => {
  it('CountUp lands on the final value, formatted by our formatter', async () => {
    render(<CountUp to={1250000} formatter={(v) => Math.round(v).toLocaleString('en-IN')} />);
    expect(await screen.findByText('12,50,000')).toBeInTheDocument();
  });

  it('AnimatedList plain mode is a labelled list that keeps links as links', () => {
    render(
      <AnimatedList
        plain
        label="Leads"
        items={['A', 'B']}
        renderItem={(_item, index) => <a href="#lead">{['A', 'B'][index]}</a>}
      />,
    );
    const list = screen.getByRole('list', { name: 'Leads' });
    expect(list).not.toHaveAttribute('tabindex');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'A' })).toHaveAttribute('href', '#lead');
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });

  it('ShinyText keeps its text readable', () => {
    render(
      <h1>
        <ShinyText text="Sign in to Scoop" trigger="view" />
      </h1>,
    );
    expect(screen.getByRole('heading', { name: 'Sign in to Scoop' })).toBeInTheDocument();
  });

  it('SpotlightCard renders its children and passes props through', () => {
    render(
      <SpotlightCard theme="light" aria-label="Panel">
        <p>Inside</p>
      </SpotlightCard>,
    );
    expect(screen.getByLabelText('Panel')).toHaveTextContent('Inside');
  });
});
