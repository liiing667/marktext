import type { Muya } from '../../../muya';
import type { ITableState } from '../../../state/types';
import { mixins } from '../../../utils';
import { LinkedList } from '../../base/linkedList/linkedList';
import Parent from '../../base/parent';
import TableCellContent from '../../content/tableCell';
import IContainerQueryBlock from '../../mixins/containerQueryBlock';
import { ScrollPage } from '../../scrollPage';
import TableBodyCell from './cell';
import TableRow from './row';

// Above this many rows, building each cell's DOM node by node is the dominant
// load cost; hydrating from one parsed string is much cheaper and produces the
// same tree.
const BULK_HYDRATE_ROW_THRESHOLD = 50;

const ALIGN_PATTERN = /^[a-z]+$/;

/**
 * Build the whole table body as one HTML string, parse it with a single
 * `innerHTML` assignment, then adopt the parsed nodes as block DOM. The
 * generated markup mirrors `createDomNode` + `InlineEngine.patch` output for
 * every row, cell and content span, so the hydrated tree is
 * indistinguishable from one built node by node. Editable mode only: the
 * read-only presentation needs per-block post-processing
 * (`prepareReadingLinks`), which the incremental path already handles.
 */
function hydrateRows(table: TableInner, state: ITableState): void {
    const { muya } = table;
    const { inlineEngine } = muya.editor;
    const editable = String(!muya.isReadOnly);
    const rowsHtml: string[] = [];
    for (const rowState of state.children) {
        const cellsHtml: string[] = [];
        for (const cellState of rowState.children) {
            const cellHtml = inlineEngine.renderInlineHtml(cellState.text, 'table.cell.content');
            const align = ALIGN_PATTERN.test(cellState.meta.align) ? cellState.meta.align : 'none';
            cellsHtml.push(`<td class="mu-table-cell" data-align="${align}"><span class="mu-content mu-table-cell-content" contenteditable="${editable}">${cellHtml}</span></td>`);
        }
        rowsHtml.push(`<tr class="mu-table-row">${cellsHtml.join('')}</tr>`);
    }
    table.domNode!.innerHTML = rowsHtml.join('');

    // HTML parsing wraps the rows in an implicit <tbody>; the block tree keeps
    // rows as direct children of the table element, so unwrap it first.
    const tableElement = table.domNode!;
    const tbody = tableElement.firstElementChild;
    if (tbody?.tagName === 'TBODY') {
        while (tbody.firstChild)
            tableElement.appendChild(tbody.firstChild);
        tbody.remove();
    }

    const rowElements = tableElement.children;
    const rowCount = state.children.length;
    for (let i = 0; i < rowCount; i++) {
        const rowState = state.children[i];
        const rowBlock = new TableRow(muya, true);
        const rowElement = rowElements[i] as HTMLElement;
        rowBlock.adoptDomNode(rowElement);
        const cellElements = rowElement.children;
        const cellStates = rowState.children;
        const cellCount = cellStates.length;
        for (let j = 0; j < cellCount; j++) {
            const cellState = cellStates[j];
            const cellBlock = new TableBodyCell(muya, cellState, true);
            const cellElement = cellElements[j] as HTMLElement;
            cellBlock.adoptDomNode(cellElement);
            const contentBlock = new TableCellContent(muya, cellState.text, true);
            contentBlock.adoptDomNode(cellElement.firstElementChild as HTMLElement);
            contentBlock.parent = cellBlock;
            cellBlock.children.append(contentBlock);
            cellBlock.parent = rowBlock;
            rowBlock.children.append(cellBlock);
        }
        rowBlock.parent = table;
        table.children.append(rowBlock);
    }
}

@mixins(IContainerQueryBlock)
class TableInner extends Parent {
    override children: LinkedList<TableRow> = new LinkedList();

    static override blockName = 'table.inner';

    static create(muya: Muya, state: ITableState) {
        const table = new TableInner(muya, state);

        if (state.children.length >= BULK_HYDRATE_ROW_THRESHOLD && !muya.isReadOnly)
            hydrateRows(table, state);
        else {
            table.append(
                ...state.children.map(child =>
                    ScrollPage.loadBlock('table.row').create(muya, child),
                ),
            );
        }

        return table;
    }

    override get path() {
        return [...this.parent!.path, 'children'];
    }

    constructor(muya: Muya, _state: ITableState) {
        super(muya);
        this.tagName = 'table';

        this.classList = ['mu-table-inner'];
        this.createDomNode();
    }

    override getState(): ITableState {
        const state: ITableState = {
            name: 'table',
            children: this.map(node => (node as TableRow).getState()),
        };

        return state;
    }
}

export default TableInner;
