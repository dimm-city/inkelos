import { mount, unmount, flushSync } from 'svelte';
import { writable } from 'svelte/store';
import StoryMap from './StoryMap.svelte';
import StorySettings from './StorySettings.svelte';
import '@xyflow/svelte/dist/style.css';

export function mountStoryMap(target, api) {
    const model = writable({ nodes: [], edges: [], selected: null, connection: null, pending: null, error: null, editing: false, text: null, textKey: null });
    const component = flushSync(() => mount(StoryMap, { target, props: { model, api } }));
    return { update: value => model.set(value), dispose: () => unmount(component) };
}
export function mountStorySettings(target, api) {
    const model = writable({ story: null, error: null });
    const component = flushSync(() => mount(StorySettings, { target, props: { model, api } }));
    return { update: value => model.set(value), dispose: () => unmount(component) };
}

import dagre from '@dagrejs/dagre';
export function arrangeStoryMap(nodes, edges) {
    const graph = new dagre.graphlib.Graph({ multigraph: true });
    graph.setGraph({ rankdir: 'TB', nodesep: 65, ranksep: 65 });
    graph.setDefaultEdgeLabel(() => ({}));
    for (const node of nodes) {
        const ports = (node.choices || []).reduce((count, choice) => count + Math.max(1, choice.connections.length), 0);
        graph.setNode(node.id, { width: node.kind === 'Functions' ? 276 : node.virtual ? 170 : 236, height: node.kind === 'Functions' ? (node.collapsed ? 70 : 70 + Math.min(360, node.members.length * 70)) : node.collapsed ? 90 + ports * 20 : node.virtual ? 80 : 180 + ports * 72 });
    }
    for (const edge of edges) graph.setEdge(edge.source, edge.target, {}, edge.id);
    dagre.layout(graph);
    return Object.fromEntries(nodes.map(node => { const value = graph.node(node.id); return [node.id, { x: value.x - value.width / 2, y: value.y - value.height / 2 }]; }));
}
