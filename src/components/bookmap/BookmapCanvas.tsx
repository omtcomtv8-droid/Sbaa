import React, { useEffect, useRef } from 'react';

interface BookmapCanvasProps {
  mode: 'Heatmap' | 'Candles' | 'Bubbles' | 'VWAP' | 'POC' | 'Volume Profile' | 'Delta' | 'CVD';
  snapshot: any;
  isRTL: boolean;
  showCandlesOverlay?: boolean;
}

function heatmapColorForRatio(ratio: number, isAsk: boolean): string {
  const t = Math.max(0, Math.min(1, ratio));
  if (t >= 0.8) {
    return isAsk
      ? `rgba(254, 240, 138, ${(0.55 + t * 0.4).toFixed(2)})`
      : `rgba(167, 243, 208, ${(0.55 + t * 0.4).toFixed(2)})`;
  }
  if (t >= 0.45) {
    return isAsk
      ? `rgba(249, 115, 22, ${(0.35 + t * 0.5).toFixed(2)})`
      : `rgba(16, 185, 129, ${(0.35 + t * 0.5).toFixed(2)})`;
  }
  return isAsk
    ? `rgba(190, 24, 93, ${(0.18 + t * 0.42).toFixed(2)})`
    : `rgba(14, 116, 144, ${(0.18 + t * 0.42).toFixed(2)})`;
}

export const BookmapCanvas: React.FC<BookmapCanvasProps> = ({
  mode,
  snapshot,
  isRTL,
  showCandlesOverlay = true,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !snapshot) return;
    const parent = canvas.parentElement;
    const width = parent ? Math.max(320, parent.clientWidth) : 820;
    const height = 410;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Clear obsidian canvas
    ctx.fillStyle = '#04060A';
    ctx.fillRect(0, 0, width, height);

    const padL = 14;
    const padR = 82;
    const padT = 28;
    const padB = 34;
    const plotW = Math.max(120, width - padL - padR);
    const plotH = Math.max(120, height - padT - padB);
    const digits = Number(snapshot.digits || 5);
    const tfSec = Number(snapshot.timeframe || 60);

    const drawGrid = () => {
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 1;
      for (let i = 0; i <= 5; i++) {
        const y = padT + (plotH * i) / 5;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(padL + plotW, y);
        ctx.stroke();
      }
      for (let j = 0; j <= 6; j++) {
        const x = padL + (plotW * j) / 6;
        ctx.beginPath();
        ctx.moveTo(x, padT);
        ctx.lineTo(x, padT + plotH);
        ctx.stroke();
      }
    };

    const drawPriceAxis = (pMin: number, pMax: number) => {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '11px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      for (let i = 0; i <= 5; i++) {
        const ratio = i / 5;
        const p = pMax - ratio * (pMax - pMin);
        const y = padT + ratio * plotH;
        ctx.fillText(p.toFixed(digits), padL + plotW + 8, y + 4);
      }
    };

    const drawLivePriceTag = (yFor: (p: number) => number, pMin: number, pMax: number, lastCandle?: any) => {
      const curP = Number(snapshot.currentPrice || lastCandle?.close || 0);
      if (!curP || curP < pMin || curP > pMax) return;
      const y = yFor(curP);
      const isUp = lastCandle ? Number(lastCandle.close) >= Number(lastCandle.open) : true;
      const color = isUp ? '#10b981' : '#f43f5e';

      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Remaining seconds countdown inside current bar
      const nowSec = Math.floor(Date.now() / 1000);
      const rem = Math.max(0, tfSec - (nowSec % tfSec));
      const mm = String(Math.floor(rem / 60)).padStart(2, '0');
      const ss = String(rem % 60).padStart(2, '0');

      const boxW = padR - 6;
      const boxY = Math.max(padT, Math.min(padT + plotH - 26, y - 13));
      ctx.fillStyle = isUp ? '#059669' : '#e11d48';
      ctx.fillRect(padL + plotW + 3, boxY, boxW, 26);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(curP.toFixed(digits), padL + plotW + 7, boxY + 11);
      ctx.fillStyle = '#fde68a';
      ctx.font = '9px "JetBrains Mono", monospace';
      ctx.fillText(`${mm}:${ss}`, padL + plotW + 7, boxY + 22);
    };

    const drawCandlesticksSeries = (
      candles: any[],
      yFor: (p: number) => number,
      alpha = 0.9,
      drawTimeLabels = false
    ) => {
      if (!candles || candles.length === 0) return;
      const count = candles.length;
      const slotW = plotW / Math.max(1, count);
      const bodyW = Math.max(3, Math.min(18, slotW * 0.64));

      candles.forEach((c, idx) => {
        const o = Number(c.open);
        const h = Number(c.high);
        const l = Number(c.low);
        const cl = Number(c.close);
        if (!(o > 0 && h > 0 && l > 0 && cl > 0)) return;

        const isUp = cl >= o;
        const isLiveBar = idx === count - 1 || c.isClosed === false;
        const xCenter = padL + (idx + 0.5) * slotW;
        const yHigh = yFor(h);
        const yLow = yFor(l);
        const yOpen = yFor(o);
        const yClose = yFor(cl);

        const wickColor = isUp ? `rgba(52, 211, 153, ${alpha})` : `rgba(251, 113, 133, ${alpha})`;
        const fillColor = isUp ? `rgba(16, 185, 129, ${alpha})` : `rgba(244, 63, 94, ${alpha})`;

        // Wick
        ctx.strokeStyle = wickColor;
        ctx.lineWidth = isLiveBar ? 1.8 : 1.3;
        ctx.beginPath();
        ctx.moveTo(xCenter, yHigh);
        ctx.lineTo(xCenter, yLow);
        ctx.stroke();

        // Body
        const top = Math.min(yOpen, yClose);
        const bodyH = Math.max(2, Math.abs(yClose - yOpen));
        ctx.fillStyle = fillColor;
        ctx.fillRect(xCenter - bodyW / 2, top, bodyW, bodyH);

        // Outline on live forming bar or crisp edge
        if (isLiveBar) {
          ctx.strokeStyle = '#fde68a';
          ctx.lineWidth = 1.1;
          ctx.strokeRect(xCenter - bodyW / 2, top, bodyW, bodyH);
        }

        if (drawTimeLabels && (idx % Math.max(1, Math.floor(count / 5)) === 0 || idx === count - 1)) {
          const tsMs = Number(c.time) > 1e11 ? Number(c.time) : Number(c.time) * 1000;
          const d = new Date(tsMs);
          const lbl = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
          ctx.fillStyle = '#64748b';
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.fillText(lbl, xCenter, padT + plotH + 18);
        }
      });
    };

    const drawUnavailableMessage = (title: string, subtitle: string) => {
      ctx.fillStyle = '#f59e0b';
      ctx.font = 'bold 14px "JetBrains Mono", monospace';
      ctx.fillText(title, padL + 24, padT + 48);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12px Cairo, sans-serif';
      ctx.fillText(subtitle, padL + 24, padT + 74);
    };

    drawGrid();

    if (snapshot.integrity?.haltAnalysis) {
      drawUnavailableMessage(
        `ANALYSIS HALTED: ${snapshot.integrity.botState}`,
        isRTL
          ? 'تم إيقاف الرسم البياني مؤقتاً لعدم صلاحية أو انقطاع البيانات الحقيقية.'
          : 'Canvas halted cleanly due to disconnected, stale, or desynced feed.'
      );
      return;
    }

    // Dedicated Live Candlesticks Mode (works for ALL Global Forex pairs)
    if (mode === 'Candles') {
      const candles: any[] = (snapshot.candles || []).slice(-48);
      if (candles.length === 0) {
        drawUnavailableMessage(
          'CANDLES NOT AVAILABLE',
          isRTL ? 'لا توجد شموع حقيقية كافية لهذا الزوج حالياً.' : 'No verified OHLC candles available for this pair.'
        );
        return;
      }

      const allPrices = candles.flatMap((c) => [Number(c.high), Number(c.low)]);
      if (snapshot.currentPrice) allPrices.push(Number(snapshot.currentPrice));
      const rawMin = Math.min(...allPrices);
      const rawMax = Math.max(...allPrices);
      const margin = Math.max((rawMax - rawMin) * 0.08, 10 ** (-digits) * 4);
      const pMin = rawMin - margin;
      const pMax = rawMax + margin;
      const span = Math.max(1e-9, pMax - pMin);
      const yFor = (p: number) => padT + ((pMax - p) / span) * plotH;

      drawCandlesticksSeries(candles, yFor, 0.94, true);

      // Optional VWAP overlay if available
      const vwapSeries: any[] = snapshot.vwap?.available ? snapshot.vwap.series || [] : [];
      if (vwapSeries.length >= 2) {
        ctx.strokeStyle = 'rgba(245, 183, 73, 0.85)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        vwapSeries.forEach((s, i) => {
          const x = padL + (i / (vwapSeries.length - 1)) * plotW;
          const y = yFor(s.vwap);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }

      // Optional POC horizontal line
      const poc = snapshot.poc?.poc;
      if (typeof poc === 'number' && poc >= pMin && poc <= pMax) {
        const yPoc = yFor(poc);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.6)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(padL, yPoc);
        ctx.lineTo(padL + plotW, yPoc);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      const lastC = candles[candles.length - 1];
      ctx.fillStyle = '#94a3b8';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(
        `${snapshot.label || snapshot.symbol} · O:${Number(lastC.open).toFixed(digits)} H:${Number(lastC.high).toFixed(digits)} L:${Number(lastC.low).toFixed(digits)} C:${Number(lastC.close).toFixed(digits)}`,
        padL,
        16
      );

      drawPriceAxis(pMin, pMax);
      drawLivePriceTag(yFor, pMin, pMax, lastC);
      return;
    }

    if (mode === 'Volume Profile' || mode === 'POC') {
      const bins: any[] = snapshot.volumeProfile?.bins || [];
      if (!snapshot.volumeProfile?.available || bins.length === 0) {
        drawUnavailableMessage(
          'REAL VOLUME NOT AVAILABLE',
          isRTL
            ? 'المزود الحالي لا يوفر حجم تداول حقيقي (Volume = 0) ولا يُسمح بتخليق حجم وهمي.'
            : 'Active provider reports zero real trade volume; Volume Profile & POC are gated.'
        );
        return;
      }
      const pMin = bins[0].priceLow;
      const pMax = bins[bins.length - 1].priceHigh;
      const maxVol = Math.max(...bins.map((b) => Number(b.totalVolume || 0)), 1e-9);
      const val = snapshot.volumeProfile?.val;
      const vah = snapshot.volumeProfile?.vah;
      const poc = snapshot.volumeProfile?.poc;

      if (typeof val === 'number' && typeof vah === 'number' && pMax > pMin) {
        const yTop = padT + ((pMax - vah) / (pMax - pMin)) * plotH;
        const yBot = padT + ((pMax - val) / (pMax - pMin)) * plotH;
        ctx.fillStyle = 'rgba(245, 183, 73, 0.06)';
        ctx.fillRect(padL, yTop, plotW, Math.max(4, yBot - yTop));
      }

      const rowH = Math.max(4, plotH / bins.length - 2);
      bins.forEach((b, idx) => {
        const y = padT + plotH - ((idx + 1) / bins.length) * plotH + 1;
        const totalRatio = (b.totalVolume || 0) / maxVol;
        const barW = Math.max(2, totalRatio * (plotW * 0.78));
        const isPoc = poc !== null && Math.abs(b.priceMid - poc) <= (b.priceHigh - b.priceLow) * 0.6;

        if (b.buyVolume > 0 || b.sellVolume > 0) {
          const buyRatio = b.buyVolume / Math.max(b.totalVolume, 1e-9);
          const buyW = barW * buyRatio;
          const sellW = barW - buyW;
          ctx.fillStyle = isPoc ? 'rgba(245, 183, 73, 0.9)' : 'rgba(16, 185, 129, 0.65)';
          ctx.fillRect(padL, y, buyW, rowH);
          ctx.fillStyle = isPoc ? 'rgba(251, 146, 60, 0.9)' : 'rgba(244, 63, 94, 0.65)';
          ctx.fillRect(padL + buyW, y, sellW, rowH);
        } else {
          ctx.fillStyle = isPoc ? 'rgba(245, 183, 73, 0.85)' : 'rgba(56, 189, 248, 0.55)';
          ctx.fillRect(padL, y, barW, rowH);
        }
      });

      if (typeof poc === 'number' && pMax > pMin) {
        const yPoc = padT + ((pMax - poc) / (pMax - pMin)) * plotH;
        ctx.strokeStyle = '#f5b749';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(padL, yPoc);
        ctx.lineTo(padL + plotW, yPoc);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#fde68a';
        ctx.font = 'bold 11px "JetBrains Mono", monospace';
        ctx.fillText(`POC ${poc.toFixed(digits)}`, padL + plotW - 130, Math.max(padT + 14, yPoc - 5));
      }

      drawPriceAxis(pMin, pMax);
      return;
    }

    if (mode === 'Delta' || mode === 'CVD') {
      const series: any[] = snapshot.delta?.series || [];
      if (!snapshot.delta?.available || series.length < 2) {
        drawUnavailableMessage(
          'EXECUTED FLOW NOT AVAILABLE',
          isRTL ? 'يتطلب بيانات صفقات منفذة حقيقية' : 'Requires real executed trade tape'
        );
        return;
      }

      const vals = series.map((s) => (mode === 'Delta' ? Number(s.delta) : Number(s.cvd)));
      const minV = Math.min(...vals, 0);
      const maxV = Math.max(...vals, 0);
      const span = Math.max(1e-6, maxV - minV);
      const zeroY = padT + (maxV / span) * plotH;

      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.beginPath();
      ctx.moveTo(padL, zeroY);
      ctx.lineTo(padL + plotW, zeroY);
      ctx.stroke();

      if (mode === 'Delta') {
        const barW = Math.max(3, (plotW / series.length) * 0.72);
        series.forEach((s, idx) => {
          const x = padL + (idx / series.length) * plotW;
          const y = padT + ((maxV - s.delta) / span) * plotH;
          ctx.fillStyle = s.delta >= 0 ? 'rgba(16, 185, 129, 0.8)' : 'rgba(244, 63, 94, 0.8)';
          const top = Math.min(y, zeroY);
          const h = Math.max(2, Math.abs(zeroY - y));
          ctx.fillRect(x, top, barW, h);
        });
      } else {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        series.forEach((s, idx) => {
          const x = padL + (idx / Math.max(1, series.length - 1)) * plotW;
          const y = padT + ((maxV - s.cvd) / span) * plotH;
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '11px "JetBrains Mono", monospace';
      ctx.fillText(maxV.toFixed(1), padL + plotW + 8, padT + 10);
      ctx.fillText('0.0', padL + plotW + 8, zeroY + 4);
      ctx.fillText(minV.toFixed(1), padL + plotW + 8, padT + plotH);
      return;
    }

    if (mode === 'VWAP') {
      const series: any[] = snapshot.vwap?.series || [];
      if (!snapshot.vwap?.available || series.length < 2) {
        drawUnavailableMessage(
          'VWAP NOT AVAILABLE',
          isRTL ? 'يتطلب صفقات منفذة أو شموع ذات حجم تداول فعلي' : 'Requires executed trades or non-zero volume bars'
        );
        return;
      }
      const allP = series.flatMap((s) => [s.price, s.upper2 ?? s.vwap, s.lower2 ?? s.vwap]);
      const pMin = Math.min(...allP);
      const pMax = Math.max(...allP);
      const span = Math.max(1e-6, pMax - pMin);
      const yFor = (p: number) => padT + ((pMax - p) / span) * plotH;

      ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
      ctx.beginPath();
      series.forEach((s, i) => {
        const x = padL + (i / (series.length - 1)) * plotW;
        const y = yFor(s.upper1);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      for (let i = series.length - 1; i >= 0; i--) {
        const x = padL + (i / (series.length - 1)) * plotW;
        ctx.lineTo(x, yFor(series[i].lower1));
      }
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#f5b749';
      ctx.lineWidth = 2;
      ctx.beginPath();
      series.forEach((s, i) => {
        const x = padL + (i / (series.length - 1)) * plotW;
        const y = yFor(s.vwap);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      series.forEach((s, i) => {
        const x = padL + (i / (series.length - 1)) * plotW;
        const y = yFor(s.price);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      drawPriceAxis(pMin, pMax);
      return;
    }

    // Heatmap & Bubbles require genuine L2 / Executed Tape
    if (mode === 'Heatmap' && (!snapshot.heatmap?.available || !(snapshot.heatmap?.snapshots || []).length)) {
      drawUnavailableMessage(
        'LEVEL 2 NOT AVAILABLE',
        isRTL
          ? 'خريطة السيولة Heatmap متاحة فقط لأزواج الفوركس المرتبطة بدفتر أوامر Level 2 حقيقي.'
          : 'True L2 Order-Book Heatmap requires verified Level 2 snapshots & incremental updates.'
      );
      return;
    }

    const snapshots: any[] = snapshot.heatmap?.snapshots || [];
    const bubbles: any[] = snapshot.bubbles?.items || [];
    const curBids: any[] = snapshot.depth?.bids || [];
    const curAsks: any[] = snapshot.depth?.asks || [];
    const recentCandles: any[] = (snapshot.candles || []).slice(-28);

    const pricesPool: number[] = [];
    snapshots.forEach((sn) => {
      pricesPool.push(sn.midPrice);
      (sn.bids || []).forEach((b: any) => pricesPool.push(b.price));
      (sn.asks || []).forEach((a: any) => pricesPool.push(a.price));
    });
    curBids.forEach((b) => pricesPool.push(b.price));
    curAsks.forEach((a) => pricesPool.push(a.price));
    bubbles.forEach((b) => pricesPool.push(b.price));
    if (showCandlesOverlay) {
      recentCandles.forEach((c) => {
        pricesPool.push(Number(c.high), Number(c.low));
      });
    }

    if (pricesPool.length === 0) {
      drawUnavailableMessage(
        'LEVEL 2 NOT AVAILABLE',
        isRTL ? 'بانتظار تدفق عمق السوق...' : 'Awaiting Level 2 order book snapshots...'
      );
      return;
    }

    const pMin = Math.min(...pricesPool);
    const pMax = Math.max(...pricesPool);
    const span = Math.max(1e-6, pMax - pMin);
    const yFor = (p: number) => padT + ((pMax - p) / span) * plotH;

    if (mode === 'Heatmap' && snapshots.length > 0) {
      const allSizes = snapshots.flatMap((sn) => [
        ...(sn.bids || []).map((b: any) => b.size),
        ...(sn.asks || []).map((a: any) => a.size),
      ]);
      const maxSz = Math.max(...allSizes, 1);
      const colW = Math.max(6, plotW / Math.max(1, snapshots.length));

      snapshots.forEach((sn, idx) => {
        const x = padL + idx * colW;
        (sn.bids || []).forEach((b: any) => {
          const ratio = b.size / maxSz;
          ctx.fillStyle = heatmapColorForRatio(ratio, false);
          ctx.fillRect(x, yFor(b.price) - 3, colW + 1, 6);
        });
        (sn.asks || []).forEach((a: any) => {
          const ratio = a.size / maxSz;
          ctx.fillStyle = heatmapColorForRatio(ratio, true);
          ctx.fillRect(x, yFor(a.price) - 3, colW + 1, 6);
        });
      });

      // Best Bid & Best Ask step lines
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      snapshots.forEach((sn, idx) => {
        const bestB = sn.bids?.[0]?.price ?? sn.midPrice;
        const x = padL + idx * colW + colW / 2;
        const y = yFor(bestB);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      ctx.strokeStyle = '#f87171';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      snapshots.forEach((sn, idx) => {
        const bestA = sn.asks?.[0]?.price ?? sn.midPrice;
        const x = padL + idx * colW + colW / 2;
        const y = yFor(bestA);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      ctx.fillStyle = '#94a3b8';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillText(
        `L2 Snapshots: ${snapshots.length} | Max Level: ${maxSz.toFixed(0)} | Candles: ${recentCandles.length}`,
        padL,
        16
      );
    }

    // Per-pair candlesticks overlaid cleanly on Heatmap / Bubbles on shared price axis
    if (showCandlesOverlay && recentCandles.length > 0) {
      drawCandlesticksSeries(recentCandles, yFor, 0.78, true);
    }

    // Draw executed volume bubbles strictly when Time & Sales trades exist
    if (bubbles.length > 0 && snapshot.bubbles?.available) {
      const maxQty = Math.max(...bubbles.map((b) => b.qty), 1);
      bubbles.forEach((b, idx) => {
        const x = padL + ((idx + 0.5) / Math.max(1, bubbles.length)) * (plotW * 0.94);
        const y = yFor(b.price);
        const r = Math.max(5, Math.min(24, 5 + (b.qty / maxQty) * 18));
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = b.side === 'buy' ? 'rgba(16, 185, 129, 0.28)' : 'rgba(244, 63, 94, 0.28)';
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = b.side === 'buy' ? '#10b981' : '#f43f5e';
        ctx.stroke();
      });
    }

    const poc = snapshot.poc?.poc;
    if (typeof poc === 'number' && poc >= pMin && poc <= pMax) {
      const yPoc = yFor(poc);
      ctx.strokeStyle = 'rgba(245, 183, 73, 0.65)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(padL, yPoc);
      ctx.lineTo(padL + plotW, yPoc);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    drawPriceAxis(pMin, pMax);
    drawLivePriceTag(yFor, pMin, pMax, recentCandles[recentCandles.length - 1]);
  }, [mode, snapshot, isRTL, showCandlesOverlay]);

  return (
    <div className="w-full overflow-hidden rounded-xl border border-white/[0.08] bg-[#04060A]">
      <canvas ref={canvasRef} className="w-full block" />
    </div>
  );
};
