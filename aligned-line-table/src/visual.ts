"use strict";
import "./../style/visual.less";
import powerbi from "powerbi-visuals-api";
import { FormattingSettingsService } from "powerbi-visuals-utils-formattingmodel";
import { valueFormatter } from "powerbi-visuals-utils-formattingutils";
import { VisualSettings } from "./settings";

import IVisual = powerbi.extensibility.visual.IVisual;
import IVisualHost = powerbi.extensibility.visual.IVisualHost;
import VisualConstructorOptions = powerbi.extensibility.visual.VisualConstructorOptions;
import VisualUpdateOptions = powerbi.extensibility.visual.VisualUpdateOptions;
import DataView = powerbi.DataView;
import DataViewMatrixNode = powerbi.DataViewMatrixNode;
import VisualTooltipDataItem = powerbi.extensibility.VisualTooltipDataItem;

const NS = "http://www.w3.org/2000/svg";

type Fmt = (v: number | null | undefined) => string;

interface SeriesRow {
    name: string;
    color: string;
    line: (number | null)[];
    cell: (number | null)[];
    total: number | null;
}

interface ChartData {
    cats: string[];
    rows: SeriesRow[];
    seriesTitle: string;
    hasSecondMeasure: boolean;
    lineName: string;
    cellName: string;
    lineFmt: Fmt;
    cellFmt: Fmt;
    totalFromModel: boolean;
}

function el(tag: string, attrs: Record<string, string | number>, parent?: Element, text?: string): SVGElement {
    const e = document.createElementNS(NS, tag) as SVGElement;
    for (const k of Object.keys(attrs)) e.setAttribute(k, String(attrs[k]));
    if (text !== undefined) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function hexToRgb(hex: string): [number, number, number] {
    const h = hex.replace("#", "");
    const f = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    return [parseInt(f.slice(0, 2), 16) || 0, parseInt(f.slice(2, 4), 16) || 0, parseInt(f.slice(4, 6), 16) || 0];
}

/** blend white → color, t in [0..1] */
function tint(hex: string, t: number): string {
    const [r, g, b] = hexToRgb(hex);
    const m = (c: number) => Math.round(255 + (c - 255) * t);
    return `rgb(${m(r)},${m(g)},${m(b)})`;
}

export class Visual implements IVisual {
    private host: IVisualHost;
    private root: HTMLElement;
    private fsService: FormattingSettingsService;
    private settings: VisualSettings;
    private lastDataView: DataView | undefined;

    constructor(options: VisualConstructorOptions) {
        this.host = options.host;
        this.fsService = new FormattingSettingsService();
        this.root = document.createElement("div");
        this.root.className = "alt-root";
        options.element.appendChild(this.root);
        this.settings = new VisualSettings();
    }

    public update(options: VisualUpdateOptions) {
        const dv = options.dataViews && options.dataViews[0];
        this.lastDataView = dv;
        this.settings = this.fsService.populateFormattingSettingsModel(VisualSettings, dv);
        this.root.innerHTML = "";

        const data = this.parse(dv);
        if (!data || data.cats.length === 0 || data.rows.length === 0) {
            const m = document.createElement("div");
            m.className = "alt-msg";
            m.textContent = "Добавьте поля: «Ось X (период)», «Серии» и хотя бы одну меру в «Значения».";
            this.root.appendChild(m);
            return;
        }
        this.render(data, options.viewport.width, options.viewport.height);
    }

    public getFormattingModel(): powerbi.visuals.FormattingModel {
        return this.fsService.buildFormattingModel(this.settings);
    }

    // ------------------------------------------------------------------ DATA
    private parse(dv: DataView | undefined): ChartData | null {
        const m = dv && dv.matrix;
        if (!m || !m.valueSources || !m.valueSources.length || !m.columns || !m.columns.root) return null;

        const vs = m.valueSources;
        const multi = vs.length > 1;
        const lineIdx = 0;
        const cellIdx = multi ? 1 : 0;

        // ---- columns hierarchy → leaves (leaf index == key in row.values)
        const cats: string[] = [];
        const catIdx = new Map<string, number>();
        const leaves: { cat: number; measure: number; total: boolean }[] = [];

        const colLevels = m.columns.levels || [];
        const fmtNodeValue = (v: any, lvl: number, levels: powerbi.DataViewHierarchyLevel[]) => {
            if (v === null || v === undefined) return "(пусто)";
            const f = levels[lvl] && levels[lvl].sources && levels[lvl].sources[0] ? levels[lvl].sources[0].format : undefined;
            return valueFormatter.format(v, f);
        };

        const walkCol = (n: DataViewMatrixNode, labels: string[], tot: boolean) => {
            const hasKids = !!(n.children && n.children.length);
            const isMeasureLeaf = multi && !hasKids;
            const nextLabels = isMeasureLeaf || n.isSubtotal ? labels : [...labels, fmtNodeValue(n.value, n.level ?? 0, colLevels)];
            const t = tot || !!n.isSubtotal;
            if (hasKids) {
                n.children!.forEach((c) => walkCol(c, nextLabels, t));
            } else {
                let cat = -1;
                if (!t) {
                    const key = nextLabels.join(" ");
                    if (!catIdx.has(key)) {
                        catIdx.set(key, cats.length);
                        cats.push(key);
                    }
                    cat = catIdx.get(key)!;
                }
                leaves.push({ cat, measure: multi ? (n.levelSourceIndex ?? 0) : 0, total: t });
            }
        };
        (m.columns.root.children || []).forEach((c) => walkCol(c, [], false));

        // ---- rows hierarchy → series
        const rowLevels = (m.rows && m.rows.levels) || [];
        const rows: SeriesRow[] = [];
        const fillRow = (node: DataViewMatrixNode, name: string) => {
            const r: SeriesRow = {
                name,
                color: this.host.colorPalette.getColor(name).value,
                line: cats.map(() => null),
                cell: cats.map(() => null),
                total: null,
            };
            const vals = (node.values || {}) as Record<string, any>;
            for (const k of Object.keys(vals)) {
                const lf = leaves[+k];
                if (!lf) continue;
                const raw = vals[k] ? vals[k].value : null;
                const val = raw === null || raw === undefined || raw === "" ? null : Number(raw);
                const mi: number = multi ? (lf.measure ?? vals[k].valueSourceIndex ?? 0) : 0;
                if (lf.total) {
                    if (mi === cellIdx) r.total = val;
                } else {
                    if (mi === lineIdx) r.line[lf.cat] = val;
                    if (mi === cellIdx) r.cell[lf.cat] = val;
                }
            }
            rows.push(r);
        };
        const walkRow = (n: DataViewMatrixNode, names: string[]) => {
            if (n.isSubtotal) return;
            const nm = [...names, fmtNodeValue(n.value, n.level ?? 0, rowLevels)];
            if (n.children && n.children.length) n.children.forEach((c) => walkRow(c, nm));
            else fillRow(n, nm.join(" "));
        };
        const rr = m.rows && m.rows.root;
        if (rr && rr.children && rr.children.length) rr.children.forEach((c) => walkRow(c, []));
        else if (rr) fillRow(rr, vs[lineIdx].displayName);

        // ---- formatters
        const allLine = rows.reduce<number[]>((a, r) => a.concat(r.line.filter((v): v is number => v !== null)), []);
        const allCell = rows.reduce<number[]>(
            (a, r) => a.concat(r.cell.filter((v): v is number => v !== null), r.total !== null ? [r.total] : []),
            []
        );
        const maxAbs = (a: number[]) => a.reduce((x, y) => Math.max(x, Math.abs(y)), 0);
        const mk = (src: powerbi.DataViewMetadataColumn, arr: number[]): Fmt => {
            const f = src.format;
            const isPct = !!f && f.indexOf("%") >= 0;
            const vf = valueFormatter.create({ format: f, value: isPct ? undefined : maxAbs(arr) || undefined });
            return (v) => (v === null || v === undefined || isNaN(v as number) ? "" : vf.format(v));
        };

        return {
            cats,
            rows,
            seriesTitle: rowLevels[0] && rowLevels[0].sources && rowLevels[0].sources[0] ? rowLevels[0].sources[0].displayName : "",
            hasSecondMeasure: multi,
            lineName: vs[lineIdx].displayName,
            cellName: vs[cellIdx].displayName,
            lineFmt: mk(vs[lineIdx], allLine),
            cellFmt: mk(vs[cellIdx], allCell),
            totalFromModel: true,
        };
    }

    // ---------------------------------------------------------------- RENDER
    private render(d: ChartData, W: number, H: number) {
        const s = this.settings;
        const n = d.cats.length;

        const axisFs = s.axis.fontSize.value;
        const tblFs = s.table.fontSize.value;
        const lblFs = s.lines.labelFontSize.value;
        const rowH = Math.max(14, s.table.rowHeight.value);
        const hdrH = rowH + 4;
        const legendH = s.legend.show.value ? s.legend.fontSize.value + 14 : 6;
        const showTotal = s.table.showTotal.value;
        const mode = String(s.table.totalMode.value.value);

        // totals
        d.rows.forEach((r) => {
            if (mode === "sum" || mode === "avg") {
                const v = r.cell.filter((x): x is number => x !== null);
                r.total = v.length ? v.reduce((a, b) => a + b, 0) / (mode === "avg" ? v.length : 1) : null;
            }
        });

        // left (header) & right (total) column widths – the same columns are used by chart and table
        const swatchW = s.table.showSwatch.value ? 14 : 0;
        const nameLen = Math.max(d.seriesTitle.length, ...d.rows.map((r) => r.name.length), 4);
        let yAxisW = 0;
        if (s.axis.showYAxis.value) yAxisW = 44;
        const headerW = clamp(nameLen * tblFs * 0.6 + 16 + swatchW, 44, Math.max(60, W * 0.3));
        const leftW = Math.max(headerW, yAxisW);
        const totalTitle = s.table.totalTitle.value || "Итого";
        const totalLen = Math.max(totalTitle.length, ...d.rows.map((r) => d.cellFmt(r.total).length), 3);
        const totalW = showTotal ? clamp(totalLen * tblFs * 0.62 + 16, 44, 110) : 6;

        const minColW = 34;
        const svgW = Math.max(W, leftW + n * minColW + totalW);
        const colW = (svgW - leftW - totalW) / n;
        const cx = (i: number) => leftW + (i + 0.5) * colW;

        const tableH = hdrH + d.rows.length * rowH;
        const minChartH = 110;
        const svgH = Math.max(H - 2, legendH + minChartH + tableH + 4);
        const tableTop = svgH - tableH;
        const plotTop = legendH + lblFs + 10;
        const plotBottom = tableTop - lblFs - 8;
        const plotH = Math.max(20, plotBottom - plotTop);

        const svg = el("svg", { width: svgW, height: svgH, viewBox: `0 0 ${svgW} ${svgH}` }) as SVGSVGElement;
        this.root.appendChild(svg);

        // ---- hover band (drawn first, under everything)
        const band = el("rect", { x: 0, y: legendH, width: colW, height: svgH - legendH, fill: "#000", opacity: 0, "pointer-events": "none" }, svg);

        // ---- legend
        if (s.legend.show.value) {
            const lfs = s.legend.fontSize.value;
            let x = 8;
            const ly = lfs + 3;
            if (d.seriesTitle) {
                el("text", { x, y: ly, "font-size": lfs, "font-weight": 700, fill: "#333" }, svg, d.seriesTitle);
                x += d.seriesTitle.length * lfs * 0.62 + 12;
            }
            for (const r of d.rows) {
                const w = r.name.length * lfs * 0.58 + 22;
                if (x + w > svgW) break;
                el("circle", { cx: x + 4, cy: ly - lfs * 0.35, r: 4, fill: r.color }, svg);
                el("text", { x: x + 12, y: ly, "font-size": lfs, fill: "#666" }, svg, r.name);
                x += w + 6;
            }
        }

        // ---- Y scale
        const flat = d.rows.reduce<number[]>((a, r) => a.concat(r.line.filter((v): v is number => v !== null)), []);
        let yMin = flat.length ? Math.min(...flat) : 0;
        let yMax = flat.length ? Math.max(...flat) : 1;
        if (s.axis.startFromZero.value) {
            yMin = Math.min(0, yMin);
            yMax = Math.max(0, yMax);
        }
        if (yMax === yMin) { yMax += 1; yMin -= 1; }
        const padY = s.axis.startFromZero.value ? 0 : (yMax - yMin) * 0.06;
        yMin -= s.axis.startFromZero.value && yMin === 0 ? 0 : padY;
        yMax += padY;
        const y = (v: number) => plotTop + (1 - (v - yMin) / (yMax - yMin)) * plotH;

        if (s.axis.showYAxis.value || s.axis.showGridlines.value) {
            const ticks = 4;
            for (let i = 0; i <= ticks; i++) {
                const v = yMin + ((yMax - yMin) * i) / ticks;
                const yy = y(v);
                if (s.axis.showGridlines.value)
                    el("line", { x1: leftW, x2: svgW - totalW, y1: yy, y2: yy, stroke: "#e6e6e6", "stroke-width": 1 }, svg);
                if (s.axis.showYAxis.value)
                    el("text", { x: leftW - 6, y: yy + axisFs * 0.35, "text-anchor": "end", "font-size": axisFs, fill: "#666" }, svg, d.lineFmt(v));
            }
        }

        // ---- lines
        const lw = s.lines.width.value;
        d.rows.forEach((r) => {
            let path = "";
            let pen = false;
            r.line.forEach((v, i) => {
                if (v === null) { pen = false; return; }
                path += `${pen ? "L" : "M"}${cx(i).toFixed(1)},${y(v).toFixed(1)} `;
                pen = true;
            });
            el("path", { d: path, fill: "none", stroke: r.color, "stroke-width": lw, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
            if (s.lines.showMarkers.value || r.line.filter((v) => v !== null).length === 1) {
                r.line.forEach((v, i) => v !== null && el("circle", { cx: cx(i), cy: y(v), r: lw + 1, fill: r.color }, svg));
            }
        });

        // ---- data labels (higher half above the point, lower half below – reduces overlaps)
        if (s.lines.showLabels.value) {
            for (let i = 0; i < n; i++) {
                const pts = d.rows
                    .map((r, ri) => ({ ri, v: r.line[i] }))
                    .filter((p): p is { ri: number; v: number } => p.v !== null)
                    .sort((a, b) => b.v - a.v);
                pts.forEach((p, rank) => {
                    const above = pts.length === 1 || rank < Math.ceil(pts.length / 2);
                    el("text", {
                        x: cx(i), y: y(p.v) + (above ? -7 : lblFs + 3), "text-anchor": "middle",
                        "font-size": lblFs, fill: "#666",
                    }, svg, d.lineFmt(p.v));
                });
            }
        }

        // ---- table: header (this row IS the shared X axis)
        const hy = tableTop;
        el("line", { x1: 0, x2: svgW, y1: hy, y2: hy, stroke: "#d4d4d4" }, svg);
        const textY = (top: number, h: number, fs: number) => top + h / 2 + fs * 0.35;
        if (d.seriesTitle)
            el("text", { x: 6, y: textY(hy, hdrH, tblFs), "font-size": tblFs, fill: "#333" }, svg, this.fit(d.seriesTitle, leftW - 10, tblFs));
        d.cats.forEach((c, i) =>
            el("text", { x: cx(i), y: textY(hy, hdrH, axisFs), "text-anchor": "middle", "font-size": axisFs, fill: "#666" }, svg, this.fit(c, colW - 2, axisFs))
        );
        if (showTotal)
            el("text", { x: svgW - totalW / 2, y: textY(hy, hdrH, tblFs), "text-anchor": "middle", "font-size": tblFs, "font-weight": 700, fill: "#333" }, svg, totalTitle);
        el("line", { x1: 0, x2: svgW, y1: hy + hdrH, y2: hy + hdrH, stroke: "#d4d4d4" }, svg);

        // ---- table body
        const cond = s.conditional;
        const posC = cond.positiveColor.value.value;
        const negC = cond.negativeColor.value.value;
        const maxCell = d.rows.reduce((a, r) => r.cell.reduce<number>((b, v) => (v === null ? b : Math.max(b, Math.abs(v))), a), 0) || 1;

        d.rows.forEach((r, ri) => {
            const top = hy + hdrH + ri * rowH;
            const ty = textY(top, rowH, tblFs);
            if (s.table.showSwatch.value) el("rect", { x: 6, y: top + rowH / 2 - 4, width: 8, height: 8, rx: 2, fill: r.color }, svg);
            el("text", { x: 6 + swatchW, y: ty, "font-size": tblFs, fill: "#333" }, svg, this.fit(r.name, leftW - 10 - swatchW, tblFs));

            r.cell.forEach((v, i) => {
                if (v === null) return;
                if (cond.enabled.value) {
                    const t = clamp(Math.abs(v) / maxCell, 0, 1) * 0.85 + 0.12;
                    el("rect", { x: leftW + i * colW + 1, y: top + 1, width: colW - 2, height: rowH - 2, fill: tint(v < 0 ? negC : posC, v === 0 ? 0 : t) }, svg);
                }
                el("text", { x: cx(i), y: ty, "text-anchor": "middle", "font-size": tblFs, fill: "#333" }, svg, d.cellFmt(v));
            });
            if (showTotal) {
                el("rect", { x: svgW - totalW + 1, y: top + 1, width: totalW - 2, height: rowH - 2, fill: "#f0f0f0" }, svg);
                if (r.total !== null)
                    el("text", { x: svgW - totalW / 2, y: ty, "text-anchor": "middle", "font-size": tblFs, "font-weight": 700, fill: "#333" }, svg, d.cellFmt(r.total));
            }
        });

        // ---- interaction (tooltip + hover band over the shared columns)
        const overlay = el("rect", { x: leftW, y: legendH, width: svgW - leftW - totalW, height: svgH - legendH, fill: "transparent" }, svg);
        const tip = this.host.tooltipService;
        const hide = () => {
            band.setAttribute("opacity", "0");
            tip.hide({ immediately: true, isTouchEvent: false });
        };
        const move = (ev: MouseEvent) => {
            const box = svg.getBoundingClientRect();
            const i = Math.floor((ev.clientX - box.left - leftW) / colW);
            if (i < 0 || i >= n) return hide();
            if (s.lines.showHoverBand.value) {
                band.setAttribute("x", String(leftW + i * colW));
                band.setAttribute("opacity", "0.05");
            }
            const items: VisualTooltipDataItem[] = d.rows
                .filter((r) => r.line[i] !== null || r.cell[i] !== null)
                .map((r) => ({
                    displayName: r.name,
                    value: d.lineFmt(r.line[i]),
                    color: r.color,
                    header: d.cats[i],
                    ...(d.hasSecondMeasure && r.cell[i] !== null ? { extraValue: `${d.cellName}: ${d.cellFmt(r.cell[i])}` } : {}),
                }));
            tip.show({ coordinates: [ev.clientX, ev.clientY], isTouchEvent: false, dataItems: items, identities: [] });
        };
        overlay.addEventListener("mousemove", move);
        overlay.addEventListener("mouseleave", hide);
    }

    /** crude text fitting without DOM measurements */
    private fit(text: string, maxPx: number, fs: number): string {
        const maxChars = Math.max(1, Math.floor(maxPx / (fs * 0.56)));
        return text.length > maxChars ? text.slice(0, Math.max(1, maxChars - 1)) + "…" : text;
    }
}
