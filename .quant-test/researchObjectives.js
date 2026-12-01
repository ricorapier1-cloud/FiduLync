"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RESEARCH_OBJECTIVES = void 0;
/** Canonical research mandate shared by MacroLync and Integrated Quant_Core. */
exports.RESEARCH_OBJECTIVES = Object.freeze({
    winRateTargetMin: 0.60,
    winRateTargetMax: 0.65,
    plannedRewardRisk: 2,
    growthPriority: 'BALANCED_GROWTH',
    drawdownPriority: 'CONTROLLED_DRAWDOWN',
    setupPolicy: 'HIGH_QUALITY_ONLY',
    dailyTradeQuota: null,
    minimumOutOfSampleTrades: 300,
    minimumWalkForwardFolds: 3,
    minimumOutOfSampleTradesPerFold: 30,
});
