import type { AdoToolCaller } from '../ado-mcp-client.ts';

import { describe, expect, test } from 'bun:test';

import { adfText, designStatusSlugs, htmlText, readTmsInventory } from './tms.ts';

interface Call { tool: string, args: Record<string, unknown> }

/** A fake MCP caller: `answers[tool]` returns the payload for that tool. */
function fakeCall(answers: Record<string, unknown>, calls: Call[] = []): AdoToolCaller {
  return async (tool, args) => {
    calls.push({ tool, args });
    const answer = answers[tool];
    if (answer instanceof Error) { throw answer; }
    return { content: [{ type: 'text', text: JSON.stringify(answer ?? { results: [] }) }] };
  };
}

const workItem = (id: number, type: string, fields: Record<string, unknown> = {}, relations: Array<{ url: string }> = []) => ({
  id,
  fields: { 'System.WorkItemType': type, 'System.Title': `${type} ${id}`, 'System.State': 'Ready', ...fields },
  relations,
});
const rel = (id: number) => ({ url: `https://dev.azure.com/org/_apis/wit/workItems/${id}` });

describe('TMS inventory (Azure DevOps)', () => {
  test('reads every Test Case with its state, coverables from relations, plan membership and anchors', async () => {
    const calls: Call[] = [];
    // Two tools are called with different arguments: answer by inspection.
    const call: AdoToolCaller = async (tool, args) => {
      calls.push({ tool, args });
      if (tool === 'wit_query') {
        const wiql = String(args.wiql ?? '');
        if (wiql.includes('Test Case')) { return payload({ results: [{ id: 11 }, { id: 12 }] }); }
        return payload({ results: [{ id: 51 }] });
      }
      if (tool === 'wit_work_item') {
        // Work item ids come back as text from `wit_query`: compare them as text here too.
        const ids = (args.ids as unknown[]).map(String);
        if (ids.includes('11')) {
          return payload({ results: [
            workItem(11, 'Test Case', { 'System.State': 'Automated', 'System.Tags': 'regression; smoke', 'System.AreaPath': 'Proj\\QA\\Checkout' }, [rel(1), rel(2)]),
            workItem(12, 'Test Case', { 'System.State': 'Ready', 'System.Tags': '' }, [rel(2)]),
          ] });
        }
        if (ids.includes('51')) { return payload({ results: [workItem(51, 'Tech Story', { 'System.Description': '<div>coverage-gap-id: e2e#feature-catalog/BR-003</div>' })] }); }
        return payload({ results: [workItem(1, 'Story'), workItem(2, 'Test Suite')] });
      }
      if (tool === 'testplan') {
        if (args.action === 'list_suites') { return payload({ results: [{ id: 900 }] }); }
        return payload({ results: [{ id: 11 }] });
      }
      return payload({});
    };

    const inv = await readTmsInventory({ call, project: 'QA', testPlanId: '77' });
    expect(inv.tests.map(t => [t.key, t.status, t.coverables, t.in_regression, t.components])).toEqual([
      ['11', 'automated', ['1'], true, ['Checkout']],
      ['12', 'ready', [], false, []],
    ]);
    expect(inv.anchors).toEqual([{ key: '51', title: 'Tech Story 51', gap_ids: ['e2e#feature-catalog/BR-003'] }]);
    expect(inv.warnings).toEqual([]);
    // The Test Suite leg is not a coverable: work item type decides, not the link name.
    expect(inv.tests[0]!.coverables).not.toContain('2');
    expect(calls.filter(c => c.tool === 'testplan').map(c => c.args.action)).toEqual(['list_suites', 'list_cases']);
  });

  test('a plan that cannot be read leaves membership unknown, never outside regression', async () => {
    const call = fakeCall({
      wit_query: { results: [{ id: 12 }] },
      wit_work_item: { results: [workItem(12, 'Test Case', { 'System.Tags': '' })] },
      testplan: new Error('Test Plan 77 not found'),
    });
    const inv = await readTmsInventory({ call, project: 'QA', testPlanId: '77' });
    expect(inv.tests[0]!.in_regression).toBeNull();
    expect(inv.warnings[0]).toContain('Test Plan 77 membership not read');
  });

  test('a regression tag says yes without any plan, and no plan means tags only', async () => {
    const calls: Call[] = [];
    const call = fakeCall({
      wit_query: { results: [{ id: 12 }, { id: 13 }] },
      wit_work_item: { results: [workItem(12, 'Test Case', { 'System.Tags': 'Regression' }), workItem(13, 'Test Case', { 'System.Tags': 'smoke' })] },
    }, calls);
    const inv = await readTmsInventory({ call, project: 'QA' });
    expect(inv.tests.map(t => [t.key, t.in_regression])).toEqual([['12', true], ['13', false]]);
    expect(calls.some(c => c.tool === 'testplan')).toBe(false);
  });

  test('a Test Case with no readable state is a warning, never a guessed slug', async () => {
    const call = fakeCall({
      wit_query: { results: [{ id: 14 }] },
      wit_work_item: { results: [workItem(14, 'Test Case', { 'System.State': '' })] },
    });
    const inv = await readTmsInventory({ call, project: 'QA' });
    expect(inv.tests[0]!.status).toBeNull();
    expect(inv.warnings[0]).toBe('14: state not read (no System.State in the response)');
  });

  test('a project with no Test Case reads an empty inventory, not a crash', async () => {
    const call = fakeCall({ wit_query: { results: [] }, wit_work_item: { results: [] } });
    const inv = await readTmsInventory({ call, project: 'QA' });
    expect(inv).toEqual({ tests: [], anchors: [], warnings: [] });
  });

  test('the design states are a caller-supplied set, slugged on read', () => {
    expect([...designStatusSlugs()]).toEqual(['new', 'design']);
    expect([...designStatusSlugs(['In Design', 'Draft'])]).toEqual(['in_design', 'draft']);
    expect(designStatusSlugs([]).size).toBe(0);
  });

  test('HTML descriptions flatten to text for the gap-id lines', () => {
    expect(htmlText('<div>a<br/>b</div>')).toBe('a b');
    expect(htmlText('plain')).toBe('plain');
    expect(htmlText(null)).toBe('');
    expect(adfText('<p>x</p>')).toBe('x');
  });
});

function payload(value: unknown): unknown {
  return { content: [{ type: 'text', text: JSON.stringify(value) }] };
}
