"use strict";
import { formattingSettings } from "powerbi-visuals-utils-formattingmodel";

const { SimpleCard, Model, ToggleSwitch, NumUpDown, ColorPicker, ItemDropdown, TextInput } = formattingSettings;

class LegendCard extends SimpleCard {
    show = new ToggleSwitch({ name: "show", displayName: "Показывать", value: true });
    fontSize = new NumUpDown({ name: "fontSize", displayName: "Размер шрифта", value: 11 });
    name = "legend";
    displayName = "Легенда";
    topLevelSlice = this.show;
    slices = [this.fontSize];
}

class AxisCard extends SimpleCard {
    fontSize = new NumUpDown({ name: "fontSize", displayName: "Размер шрифта", value: 11 });
    showYAxis = new ToggleSwitch({ name: "showYAxis", displayName: "Ось Y", value: false });
    showGridlines = new ToggleSwitch({ name: "showGridlines", displayName: "Линии сетки", value: false });
    startFromZero = new ToggleSwitch({ name: "startFromZero", displayName: "Ось Y от нуля", value: false });
    name = "axis";
    displayName = "Оси";
    slices = [this.fontSize, this.showYAxis, this.showGridlines, this.startFromZero];
}

class LinesCard extends SimpleCard {
    width = new NumUpDown({ name: "width", displayName: "Толщина линии", value: 2 });
    showMarkers = new ToggleSwitch({ name: "showMarkers", displayName: "Маркеры", value: false });
    showLabels = new ToggleSwitch({ name: "showLabels", displayName: "Подписи данных", value: true });
    labelFontSize = new NumUpDown({ name: "labelFontSize", displayName: "Размер подписей", value: 10 });
    showHoverBand = new ToggleSwitch({ name: "showHoverBand", displayName: "Подсветка периода при наведении", value: true });
    name = "lines";
    displayName = "Линии";
    slices = [this.width, this.showMarkers, this.showLabels, this.labelFontSize, this.showHoverBand];
}

const TOTAL_MODES = [
    { value: "model", displayName: "Из модели (мера на уровне итога)" },
    { value: "sum", displayName: "Сумма по периодам" },
    { value: "avg", displayName: "Среднее по периодам" },
];

class TableCard extends SimpleCard {
    fontSize = new NumUpDown({ name: "fontSize", displayName: "Размер шрифта", value: 11 });
    rowHeight = new NumUpDown({ name: "rowHeight", displayName: "Высота строки", value: 20 });
    showSwatch = new ToggleSwitch({ name: "showSwatch", displayName: "Цветовой маркер серии", value: false });
    showTotal = new ToggleSwitch({ name: "showTotal", displayName: "Колонка «Итого»", value: true });
    totalMode = new ItemDropdown({
        name: "totalMode",
        displayName: "Расчёт итога",
        items: TOTAL_MODES,
        value: TOTAL_MODES[0],
    });
    totalTitle = new TextInput({ name: "totalTitle", displayName: "Заголовок итога", value: "Итого", placeholder: "Итого" });
    name = "table";
    displayName = "Таблица";
    slices = [this.fontSize, this.rowHeight, this.showSwatch, this.showTotal, this.totalMode, this.totalTitle];
}

class ConditionalCard extends SimpleCard {
    enabled = new ToggleSwitch({ name: "enabled", displayName: "Включить", value: true });
    positiveColor = new ColorPicker({ name: "positiveColor", displayName: "Положительные", value: { value: "#8DC26F" } });
    negativeColor = new ColorPicker({ name: "negativeColor", displayName: "Отрицательные", value: { value: "#E0B25A" } });
    name = "conditional";
    displayName = "Условное форматирование ячеек";
    topLevelSlice = this.enabled;
    slices = [this.positiveColor, this.negativeColor];
}

export class VisualSettings extends Model {
    legend = new LegendCard();
    axis = new AxisCard();
    lines = new LinesCard();
    table = new TableCard();
    conditional = new ConditionalCard();
    cards = [this.legend, this.axis, this.lines, this.table, this.conditional];
}
