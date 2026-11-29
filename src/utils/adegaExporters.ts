import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type { AdegaReportsBundle } from '../types/adegaReports';
import { normalizePaymentMethod } from '../types/finance';
import { SALE_STATUS_LABELS, normalizeSaleStatus } from './adegaSales';
import {
  formatCurrencyBRL,
  formatDateBR,
  formatDateInTimezone,
  formatSaleItemsSummary,
  getSaleOrigin,
} from './finance';
import { formatStockQty, MOVEMENT_TYPE_LABELS } from './inventory';

/**
 * Neutraliza prefixos de formula em celulas textuais de CSV/Excel para prevenir formula injection.
 */
export function sanitizeSpreadsheetCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  if (!str) return '';
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function buildAdegaCsvCell(value: string | number | null | undefined): string {
  const safe = sanitizeSpreadsheetCell(value).replace(/"/g, '""');
  return `"${safe}"`;
}

export function describeActiveAdegaFilters(bundle: AdegaReportsBundle): string {
  const parts: string[] = [
    `Período: ${bundle.range.label} (${formatDateBR(bundle.range.start)} a ${formatDateBR(bundle.range.end)})`,
  ];
  if (bundle.filters.category !== 'all') {
    parts.push(`Categoria: ${bundle.filters.category}`);
  }
  if (bundle.filters.productId !== 'all') {
    const prod = bundle.availableProductsFilter.find(
      (p) => p.id === bundle.filters.productId,
    );
    parts.push(`Produto: ${prod?.name || bundle.filters.productId}`);
  }
  if (bundle.filters.saleType !== 'all') {
    const labels: Record<string, string> = {
      manual: 'Balcão / Manual',
      online: 'Cardápio Online',
      combos_only: 'Somente Combos',
      products_only: 'Somente Produtos',
      cancelled_or_refunded: 'Canceladas / Estornadas',
    };
    parts.push(`Tipo: ${labels[bundle.filters.saleType] || bundle.filters.saleType}`);
  }
  return parts.join(' | ');
}

export function buildAdegaCsvContent(bundle: AdegaReportsBundle): string {
  const lines: string[] = [];
  const pushRow = (cols: Array<string | number | null | undefined>) => {
    lines.push(cols.map(buildAdegaCsvCell).join(';'));
  };

  pushRow(['MGW GESTÃO — RELATÓRIO GERENCIAL (SEGMENTO ADEGA)']);
  pushRow(['Estabelecimento', bundle.establishmentName]);
  pushRow(['Fuso Horário', bundle.range.timezone]);
  pushRow(['Filtros Aplicados', describeActiveAdegaFilters(bundle)]);
  pushRow([]);

  pushRow(['RESUMO EXECUTIVO E FINANCEIRO', 'Valor']);
  pushRow(['Faturamento do período (líquido de descontos)', bundle.periodKpis.revenue.toFixed(2)]);
  pushRow(['Subtotal bruto antes de descontos', bundle.periodKpis.grossSubtotalBeforeDiscounts.toFixed(2)]);
  pushRow(['Descontos aplicados', bundle.periodKpis.discountsTotal.toFixed(2)]);
  pushRow(['Vendas concluídas', bundle.periodKpis.salesCount]);
  pushRow(['Ticket médio', bundle.periodKpis.averageTicket.toFixed(2)]);
  pushRow([
    'Custo estimado das mercadorias vendidas',
    bundle.periodKpis.costCoverage === 'unavailable'
      ? 'Indisponível (sem custo cadastrado)'
      : bundle.periodKpis.estimatedCost.toFixed(2),
  ]);
  pushRow([
    'Lucro bruto estimado (Receita - Custo)',
    bundle.periodKpis.grossProfit === null
      ? 'Indisponível'
      : bundle.periodKpis.grossProfit.toFixed(2),
  ]);
  pushRow([
    'Margem bruta estimada (%)',
    bundle.periodKpis.grossMarginPercent === null
      ? 'Indisponível'
      : `${bundle.periodKpis.grossMarginPercent.toFixed(1)}%`,
  ]);
  pushRow(['Despesas do período', bundle.periodKpis.expensesTotal.toFixed(2)]);
  pushRow(['Resultado financeiro (Receitas - Despesas)', bundle.periodKpis.financialResult.toFixed(2)]);
  pushRow(['Vendas canceladas (qtd / valor)', `${bundle.periodKpis.cancelledCount} / ${bundle.periodKpis.cancelledAmount.toFixed(2)}`]);
  pushRow(['Vendas estornadas (qtd / valor)', `${bundle.periodKpis.refundedCount} / ${bundle.periodKpis.refundedAmount.toFixed(2)}`]);
  pushRow([]);

  pushRow(['VENDAS POR PRODUTO']);
  pushRow([
    'Produto',
    'Categoria',
    'Unidade Base',
    'Qtd Total (Base)',
    'Preço Médio (Base)',
    'Faturamento Direto',
    'Custo Estimado',
    'Lucro Bruto Estimado',
    'Qtd via Combos',
  ]);
  if (bundle.productSales.length === 0) {
    pushRow(['Nenhum produto vendido com os filtros selecionados']);
  } else {
    for (const p of bundle.productSales) {
      pushRow([
        p.name,
        p.category,
        p.baseUnit,
        p.quantityBaseSold,
        p.averageSalePricePerBase.toFixed(2),
        p.directSalesRevenue.toFixed(2),
        p.estimatedCost.toFixed(2),
        p.grossProfit === null ? 'Indisponível' : p.grossProfit.toFixed(2),
        p.comboComponentBaseQty,
      ]);
    }
  }
  pushRow([]);

  pushRow(['VENDAS POR UNIDADE / EMBALAGEM']);
  pushRow([
    'Produto',
    'Embalagem / Unidade',
    'Fator de Conversão',
    'Qtd Vendida (Embalagem)',
    'Qtd Base Equivalente',
    'Preço Médio Embalagem',
    'Faturamento',
  ]);
  for (const pk of bundle.packagingSales) {
    pushRow([
      pk.productName,
      pk.unitLabel,
      pk.conversionFactor,
      pk.quantitySoldInPackage,
      `${pk.baseQuantitySold} ${pk.baseUnit}`,
      pk.averagePackagePrice.toFixed(2),
      pk.revenue.toFixed(2),
    ]);
  }
  pushRow([]);

  pushRow(['ANÁLISE DE COMBOS']);
  pushRow([
    'Combo',
    'Categoria',
    'Qtd Vendida',
    'Preço Médio',
    'Faturamento',
    'Custo Componentes',
    'Lucro Bruto Estimado',
    'Margem (%)',
  ]);
  for (const c of bundle.comboAnalysis) {
    pushRow([
      c.name,
      c.category,
      c.quantitySold,
      c.averageSalePrice.toFixed(2),
      c.revenue.toFixed(2),
      c.estimatedCost.toFixed(2),
      c.grossProfit === null ? 'Indisponível' : c.grossProfit.toFixed(2),
      c.grossMarginPercent === null ? 'Indisponível' : `${c.grossMarginPercent.toFixed(1)}%`,
    ]);
  }
  pushRow([]);

  pushRow(['ESTOQUE E GIRO POR PRODUTO']);
  pushRow([
    'Produto',
    'Categoria',
    'Unidade Base',
    'Saldo Atual',
    'Mínimo',
    'Entradas no Período',
    'Saídas Totais no Período',
    'Consumo Vendas',
    'Consumo Combos',
    'Perdas / Ajustes Saída',
    'Situação',
  ]);
  for (const s of bundle.stockProducts) {
    pushRow([
      s.name,
      s.category,
      s.baseUnit,
      s.availableQty,
      s.minStockQty,
      s.entriesBaseInPeriod,
      s.exitsBaseInPeriod,
      s.saleExitBaseInPeriod,
      s.comboExitBaseInPeriod,
      s.lossAndAdjustmentOutBaseInPeriod,
      s.healthStatus,
    ]);
  }
  pushRow([]);

  pushRow(['VENDAS DETALHADAS DO PERÍODO']);
  pushRow([
    'Data',
    'Status',
    'Origem',
    'Itens',
    'Desconto',
    'Total',
    'Forma de Pagamento',
    'Observação',
  ]);
  for (const s of bundle.filteredSales) {
    const st = normalizeSaleStatus(s.status);
    pushRow([
      formatDateBR(s.date),
      SALE_STATUS_LABELS[st],
      getSaleOrigin(s) === 'online' ? 'Cardápio Online' : 'Manual',
      formatSaleItemsSummary(s),
      (Number(s.discountAmount) || 0).toFixed(2),
      s.totalAmount.toFixed(2),
      normalizePaymentMethod(s.paymentMethod),
      s.note || '',
    ]);
  }

  return `\uFEFF${lines.join('\r\n')}`;
}

export function exportAdegaReportToCSV(bundle: AdegaReportsBundle): string {
  const csvContent = buildAdegaCsvContent(bundle);
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute(
      'download',
      `mgw-adega-relatorio-${bundle.range.start}-a-${bundle.range.end}.csv`,
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
  return csvContent;
}

export function buildAdegaWorkbook(bundle: AdegaReportsBundle): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const filterDesc = describeActiveAdegaFilters(bundle);

  const summaryRows = [
    { Indicador: 'Estabelecimento', Valor: sanitizeSpreadsheetCell(bundle.establishmentName) },
    { Indicador: 'Segmento', Valor: 'Adega de Bebidas' },
    { Indicador: 'Filtros aplicados', Valor: sanitizeSpreadsheetCell(filterDesc) },
    { Indicador: 'Fuso horário', Valor: bundle.range.timezone },
    { Indicador: 'Faturamento líquido de descontos (R$)', Valor: bundle.periodKpis.revenue },
    { Indicador: 'Subtotal bruto antes de descontos (R$)', Valor: bundle.periodKpis.grossSubtotalBeforeDiscounts },
    { Indicador: 'Descontos aplicados (R$)', Valor: bundle.periodKpis.discountsTotal },
    { Indicador: 'Quantidade de vendas concluídas', Valor: bundle.periodKpis.salesCount },
    { Indicador: 'Ticket médio (R$)', Valor: bundle.periodKpis.averageTicket },
    {
      Indicador: 'Custo estimado dos produtos/combos (R$)',
      Valor:
        bundle.periodKpis.costCoverage === 'unavailable'
          ? 'Indisponível'
          : bundle.periodKpis.estimatedCost,
    },
    {
      Indicador: 'Lucro bruto estimado (R$)',
      Valor:
        bundle.periodKpis.grossProfit === null
          ? 'Indisponível'
          : bundle.periodKpis.grossProfit,
    },
    {
      Indicador: 'Margem bruta estimada (%)',
      Valor:
        bundle.periodKpis.grossMarginPercent === null
          ? 'Indisponível'
          : bundle.periodKpis.grossMarginPercent,
    },
    { Indicador: 'Despesas totais do período (R$)', Valor: bundle.periodKpis.expensesTotal },
    {
      Indicador: 'Resultado financeiro — Receitas menos Despesas (R$)',
      Valor: bundle.periodKpis.financialResult,
    },
    { Indicador: 'Vendas balcão/manual (R$)', Valor: bundle.periodKpis.manualRevenue },
    { Indicador: 'Pedidos cardápio online (R$)', Valor: bundle.periodKpis.onlineRevenue },
    { Indicador: 'Vendas canceladas (qtd)', Valor: bundle.periodKpis.cancelledCount },
    { Indicador: 'Valor cancelado (R$)', Valor: bundle.periodKpis.cancelledAmount },
    { Indicador: 'Vendas estornadas (qtd)', Valor: bundle.periodKpis.refundedCount },
    { Indicador: 'Valor estornado (R$)', Valor: bundle.periodKpis.refundedAmount },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Resumo_Adega');

  const productRows = bundle.productSales.map((p) => ({
    Produto: sanitizeSpreadsheetCell(p.name),
    Categoria: sanitizeSpreadsheetCell(p.category),
    Unidade_Base: p.baseUnit,
    Qtd_Total_Base: p.quantityBaseSold,
    Qtd_Direta: p.directSalesBaseQty,
    Qtd_Via_Combos: p.comboComponentBaseQty,
    Preco_Medio_Base_RS: p.averageSalePricePerBase,
    Faturamento_Direto_RS: p.directSalesRevenue,
    Custo_Estimado_RS: p.estimatedCost,
    Lucro_Bruto_Estimado_RS: p.grossProfit ?? 'Indisponível',
    Margem_Bruta_Pct: p.grossMarginPercent ?? 'Indisponível',
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      productRows.length > 0
        ? productRows
        : [{ Produto: 'Sem vendas de produtos no filtro selecionado' }],
    ),
    'Produtos',
  );

  const packagingRows = bundle.packagingSales.map((pk) => ({
    Produto: sanitizeSpreadsheetCell(pk.productName),
    Categoria: sanitizeSpreadsheetCell(pk.category),
    Unidade_Embalagem: sanitizeSpreadsheetCell(pk.unitLabel),
    Fator_Conversao: pk.conversionFactor,
    Qtd_Vendida_Embalagem: pk.quantitySoldInPackage,
    Qtd_Equivalente_Base: pk.baseQuantitySold,
    Unidade_Base: pk.baseUnit,
    Preco_Medio_Embalagem_RS: pk.averagePackagePrice,
    Faturamento_RS: pk.revenue,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      packagingRows.length > 0
        ? packagingRows
        : [{ Produto: 'Sem vendas por embalagem no filtro' }],
    ),
    'Unidades_Embalagens',
  );

  const comboRows = bundle.comboAnalysis.map((c) => ({
    Combo: sanitizeSpreadsheetCell(c.name),
    Categoria: sanitizeSpreadsheetCell(c.category),
    Quantidade_Vendida: c.quantitySold,
    Preco_Medio_RS: c.averageSalePrice,
    Faturamento_RS: c.revenue,
    Custo_Componentes_RS: c.estimatedCost,
    Lucro_Bruto_Estimado_RS: c.grossProfit ?? 'Indisponível',
    Margem_Bruta_Pct: c.grossMarginPercent ?? 'Indisponível',
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      comboRows.length > 0
        ? comboRows
        : [{ Combo: 'Sem vendas de combos no filtro selecionado' }],
    ),
    'Combos',
  );

  const stockRows = bundle.stockProducts.map((s) => ({
    Produto: sanitizeSpreadsheetCell(s.name),
    Categoria: sanitizeSpreadsheetCell(s.category),
    Unidade_Base: s.baseUnit,
    Saldo_Atual: s.availableQty,
    Estoque_Minimo: s.minStockQty,
    Custo_Medio_Unit_RS: s.averageUnitCost,
    Valor_Estoque_Custo_RS: s.stockValueAtCost,
    Entradas_Periodo: s.entriesBaseInPeriod,
    Saidas_Periodo: s.exitsBaseInPeriod,
    Consumo_Vendas: s.saleExitBaseInPeriod,
    Consumo_Combos: s.comboExitBaseInPeriod,
    Perdas_Ajustes_Saida: s.lossAndAdjustmentOutBaseInPeriod,
    Situacao: s.healthStatus,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      stockRows.length > 0 ? stockRows : [{ Produto: 'Sem itens de estoque' }],
    ),
    'Estoque_Giro',
  );

  const movementRows = bundle.filteredMovements.slice(0, 500).map((m) => ({
    Data: formatDateBR(formatDateInTimezone(new Date(m.createdAtMs), bundle.range.timezone)),
    Tipo: MOVEMENT_TYPE_LABELS[m.movementType] || m.movementType,
    Direcao: m.direction === 'in' ? 'Entrada' : 'Saída',
    Qtd_Informada: m.inputQuantity,
    Unidade: sanitizeSpreadsheetCell(m.inputUnit),
    Qtd_Base: m.baseQuantity,
    Custo_Total_RS: m.totalCost,
    Motivo: sanitizeSpreadsheetCell(m.reason || m.notes || ''),
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      movementRows.length > 0
        ? movementRows
        : [{ Data: 'Sem movimentações no filtro selecionado' }],
    ),
    'Movimentacoes',
  );

  const salesRows = bundle.filteredSales.map((s) => ({
    Data: formatDateBR(s.date),
    Status: SALE_STATUS_LABELS[normalizeSaleStatus(s.status)],
    Origem: getSaleOrigin(s) === 'online' ? 'Cardápio Online' : 'Manual',
    Itens: sanitizeSpreadsheetCell(formatSaleItemsSummary(s)),
    Desconto_RS: Number(s.discountAmount) || 0,
    Valor_Total_RS: s.totalAmount,
    Pagamento: normalizePaymentMethod(s.paymentMethod),
    Observacao: sanitizeSpreadsheetCell(s.note || ''),
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      salesRows.length > 0 ? salesRows : [{ Data: 'Sem vendas no filtro selecionado' }],
    ),
    'Vendas',
  );

  const expenseRows = bundle.filteredExpenses.map((e) => ({
    Data: formatDateBR(e.date),
    Descricao: sanitizeSpreadsheetCell(e.description),
    Categoria: sanitizeSpreadsheetCell(e.category),
    Pagamento: normalizePaymentMethod(e.paymentMethod),
    Valor_RS: e.amount,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      expenseRows.length > 0 ? expenseRows : [{ Data: 'Sem despesas no período' }],
    ),
    'Despesas',
  );

  return wb;
}

export function exportAdegaReportToExcel(bundle: AdegaReportsBundle): void {
  const wb = buildAdegaWorkbook(bundle);
  XLSX.writeFile(
    wb,
    `mgw-adega-relatorio-${bundle.range.start}-a-${bundle.range.end}.xlsx`,
  );
}

export function buildAdegaPdfDocument(bundle: AdegaReportsBundle): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFillColor(11, 13, 17);
  doc.rect(0, 0, 210, 34, 'F');

  doc.setTextColor(245, 183, 49);
  doc.setFontSize(17);
  doc.setFont('helvetica', 'bold');
  doc.text('MGW GESTÃO — RELATÓRIO ADEGA', 14, 14);

  doc.setTextColor(243, 244, 246);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`${bundle.establishmentName} · Fuso: ${bundle.range.timezone}`, 14, 21);
  doc.text(describeActiveAdegaFilters(bundle).slice(0, 105), 14, 27);

  const getLastY = (fallback: number) =>
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
      ?.finalY ?? fallback;

  doc.setTextColor(17, 24, 39);
  doc.setFontSize(11.5);
  doc.setFont('helvetica', 'bold');
  doc.text('1. Indicadores Financeiros e Comerciais', 14, 43);

  autoTable(doc, {
    startY: 46,
    head: [['Indicador', 'Valor']],
    body: [
      ['Faturamento do período (líquido de descontos)', formatCurrencyBRL(bundle.periodKpis.revenue)],
      ['Subtotal bruto antes de descontos', formatCurrencyBRL(bundle.periodKpis.grossSubtotalBeforeDiscounts)],
      ['Descontos aplicados', formatCurrencyBRL(bundle.periodKpis.discountsTotal)],
      ['Vendas concluídas / Ticket médio', `${bundle.periodKpis.salesCount} vendas · ${formatCurrencyBRL(bundle.periodKpis.averageTicket)}`],
      [
        'Custo estimado das mercadorias',
        bundle.periodKpis.costCoverage === 'unavailable'
          ? 'Indisponível (cadastre custos)'
          : formatCurrencyBRL(bundle.periodKpis.estimatedCost),
      ],
      [
        'Lucro bruto estimado (Receita - Custo)',
        bundle.periodKpis.grossProfit === null
          ? 'Indisponível'
          : `${formatCurrencyBRL(bundle.periodKpis.grossProfit)} (${bundle.periodKpis.grossMarginPercent?.toFixed(1).replace('.', ',') ?? '0,0'}%)`,
      ],
      ['Despesas do período', formatCurrencyBRL(bundle.periodKpis.expensesTotal)],
      ['Resultado financeiro (Receitas - Despesas)', formatCurrencyBRL(bundle.periodKpis.financialResult)],
      [
        'Cancelamentos / Estornos',
        `${bundle.periodKpis.cancelledCount} cancel. (${formatCurrencyBRL(bundle.periodKpis.cancelledAmount)}) · ${bundle.periodKpis.refundedCount} estorn. (${formatCurrencyBRL(bundle.periodKpis.refundedAmount)})`,
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [24, 28, 36], textColor: [245, 183, 49] },
    styles: { fontSize: 9, cellPadding: 2.3 },
  });

  if (bundle.productSales.length > 0) {
    doc.setFontSize(11.5);
    doc.setFont('helvetica', 'bold');
    doc.text('2. Top Produtos Vendidos', 14, getLastY(115) + 9);

    autoTable(doc, {
      startY: getLastY(115) + 12,
      head: [['Produto', 'Categoria', 'Qtd Base', 'Faturamento Direto', 'Lucro Bruto']],
      body: bundle.productSales.slice(0, 15).map((p) => [
        p.name,
        p.category,
        `${formatStockQty(p.quantityBaseSold)} ${p.baseUnit}`,
        formatCurrencyBRL(p.directSalesRevenue),
        p.grossProfit === null ? 'Indisponível' : formatCurrencyBRL(p.grossProfit),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [24, 28, 36], textColor: [245, 183, 49] },
      styles: { fontSize: 8.5, cellPadding: 2 },
    });
  }

  if (bundle.comboAnalysis.length > 0) {
    doc.setFontSize(11.5);
    doc.setFont('helvetica', 'bold');
    doc.text('3. Combos Vendidos e Margem', 14, getLastY(160) + 9);

    autoTable(doc, {
      startY: getLastY(160) + 12,
      head: [['Combo', 'Qtd', 'Faturamento', 'Custo Comp.', 'Lucro Bruto']],
      body: bundle.comboAnalysis.slice(0, 12).map((c) => [
        c.name,
        `${c.quantitySold} un`,
        formatCurrencyBRL(c.revenue),
        formatCurrencyBRL(c.estimatedCost),
        c.grossProfit === null ? 'Indisponível' : formatCurrencyBRL(c.grossProfit),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [24, 28, 36], textColor: [245, 183, 49] },
      styles: { fontSize: 8.5, cellPadding: 2 },
    });
  }

  const criticalStock = [
    ...bundle.outOfStockProducts,
    ...bundle.lowStockProducts,
  ];
  if (criticalStock.length > 0) {
    doc.setFontSize(11.5);
    doc.setFont('helvetica', 'bold');
    doc.text('4. Alertas de Estoque (Baixo / Sem Estoque)', 14, getLastY(200) + 9);

    autoTable(doc, {
      startY: getLastY(200) + 12,
      head: [['Produto', 'Saldo Atual', 'Mínimo', 'Situação']],
      body: criticalStock.slice(0, 15).map((s) => [
        s.name,
        `${formatStockQty(s.availableQty)} ${s.baseUnit}`,
        `${formatStockQty(s.minStockQty)} ${s.baseUnit}`,
        s.healthStatus === 'out_of_stock' ? 'Sem estoque' : 'Estoque baixo',
      ]),
      theme: 'striped',
      headStyles: { fillColor: [24, 28, 36], textColor: [245, 183, 49] },
      styles: { fontSize: 8.5, cellPadding: 2 },
    });
  }

  if (bundle.filteredSales.length > 0) {
    doc.setFontSize(11.5);
    doc.setFont('helvetica', 'bold');
    doc.text('5. Vendas do Período', 14, getLastY(230) + 9);

    autoTable(doc, {
      startY: getLastY(230) + 12,
      head: [['Data', 'Status', 'Origem', 'Itens', 'Total', 'Pagamento']],
      body: bundle.filteredSales.slice(0, 40).map((s) => [
        formatDateBR(s.date),
        SALE_STATUS_LABELS[normalizeSaleStatus(s.status)],
        getSaleOrigin(s) === 'online' ? 'Online' : 'Manual',
        formatSaleItemsSummary(s),
        formatCurrencyBRL(s.totalAmount),
        normalizePaymentMethod(s.paymentMethod),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [24, 28, 36], textColor: [245, 183, 49] },
      styles: { fontSize: 8, cellPadding: 1.8 },
    });
  }

  return doc;
}

export function exportAdegaReportToPDF(bundle: AdegaReportsBundle): void {
  const doc = buildAdegaPdfDocument(bundle);
  doc.save(
    `mgw-adega-relatorio-${bundle.range.start}-a-${bundle.range.end}.pdf`,
  );
}
