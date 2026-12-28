// 波可龍 APP 純邏輯（node 可測）：搜尋/篩選/排序/扭蛋標示/評價色階
(function (global) {
  'use strict';

  function ratingClass(rating) {
    if (rating == null) return 'rating-none';
    if (rating >= 10) return 'rating-gold';
    if (rating >= 9) return 'rating-orange';
    if (rating >= 8) return 'rating-teal';
    if (rating >= 7) return 'rating-slate';
    return 'rating-gray';
  }

  function matchesQuery(c, q) {
    if (!q) return true;
    var s = String(q).trim().toLowerCase().replace(/^no\.?/, '');
    if (!s) return true;
    if (String(c.dexNo) === s) return true;
    return (c.nameZh && c.nameZh.toLowerCase().indexOf(s) >= 0) ||
           (c.nameJa && c.nameJa.toLowerCase().indexOf(s) >= 0);
  }

  // opts: {query, element, favoritesOnly, favorites:Set/array, minRating, typeZh, effect, soulJa, sort}
  function filterCharacters(chars, opts) {
    opts = opts || {};
    var favs = opts.favorites instanceof Set ? opts.favorites : new Set(opts.favorites || []);
    var out = chars.filter(function (c) {
      if (!matchesQuery(c, opts.query)) return false;
      if (opts.element && c.mainElement !== opts.element) return false;
      if (opts.favoritesOnly && !favs.has(c.dexNo)) return false;
      if (opts.minRating && (c.rating == null || c.rating < opts.minRating)) return false;
      if (opts.typeZh && !(c.typesZh || []).includes(opts.typeZh)) return false;
      if (opts.effect && !(c.effectLabels || []).includes(opts.effect)) return false;
      if (opts.soulJa && !(c.recSouls || []).some(function (s) { return s.ja === opts.soulJa; })) return false;
      return true;
    });
    var sort = opts.sort || 'newest';
    out.sort(function (a, b) {
      if (sort === 'rating') return (b.rating || 0) - (a.rating || 0) || b.dexNo - a.dexNo;
      if (sort === 'dexAsc') return a.dexNo - b.dexNo;
      if (sort === 'dexDesc' || sort === 'newest') return b.dexNo - a.dexNo;
      return b.dexNo - a.dexNo;
    });
    return out;
  }

  // 扭蛋 pickup 標示：★7 直接入手 / 抽到 ○○ → 進化成 ★7 / 中性標示
  function gachaLabel(p) {
    if (!p) return '';
    if (p.baseRarity === 7 && p.character) return '★7 直接入手';
    var evolved = p.evolved || [];
    if (evolved.length > 1) {
      return '抽到 ' + p.nameJa + ' → 進化成 ★7（' + evolved.length + ' 種形態）';
    }
    if (evolved.length === 1) {
      var target = (p.maxForm && p.maxForm.nameJa) || evolved[0].nameJa;
      return '抽到 ' + p.nameJa + ' → 進化成 ★7' + (target && target !== p.nameJa ? '（' + target + '）' : '');
    }
    if (p.maxRarity === 7 && p.maxForm) return '進化後 ★7（' + p.maxForm.nameJa + '）';
    return '★' + (p.maxRarity || '?') + ' 角色';
  }

  function gachaTargetDex(p) {
    if (!p) return null;
    if (p.character && p.character.dexNo) return p.character.dexNo;
    if (p.maxForm && p.maxForm.dexNo) return p.maxForm.dexNo;
    if (p.evolved && p.evolved[0] && p.evolved[0].dexNo) return p.evolved[0].dexNo;
    return p.dexNo || null;
  }

  // 扭蛋是否進行中：endsAt 為 null（常駐）或尚未到期
  function isBannerActive(b, now) {
    if (!b) return false;
    if (b.endsAt == null) return true;
    return b.endsAt > (now == null ? Date.now() : now);
  }
  function splitBanners(banners, now) {
    var active = [], ended = [];
    (banners || []).forEach(function (b) {
      (isBannerActive(b, now) ? active : ended).push(b);
    });
    return { active: active, ended: ended };
  }

  // 聯動判斷（資料驅動，與 Muse 版 server/src/collab.ts 同規則）：
  // 進行中的聯動扭蛋才顯示聯動分頁；結束自動拿掉，新聯動自動新增。
  // data.gacha.collab 是 Muse 版偵測結果隨資料同步過來的，優先採用，
  // 兩邊判斷才不會分岔；舊快取沒有該欄位時才用本機規則推斷。
  var EVA_DEADLINE = Date.parse('2026-12-27T23:59:00+09:00');
  function bannerEndsAt(b, now) {
    if (!b) return null;
    if (b.endsAt != null) return b.endsAt;
    // EVA 池期間曾解析不到 endsAt；已知截止後不可讓舊快取把分頁留著
    var t = now == null ? Date.now() : now;
    if (t > EVA_DEADLINE &&
        (/エヴァ/.test(b.nameJa || '') || /EVA/.test(b.nameJa || ''))) {
      return EVA_DEADLINE;
    }
    return null;
  }
  function pickupDexesOf(b) {
    var dexes = [];
    ((b && b.pickups) || []).forEach(function (p) {
      [p.character, p.maxForm].concat(p.evolved || []).forEach(function (x) {
        if (x && x.dexNo && dexes.indexOf(x.dexNo) < 0) dexes.push(x.dexNo);
      });
    });
    return dexes;
  }
  function isCollabBanner(b, byDex) {
    if (!b) return false;
    if (/コラボ/.test(b.nameJa || '') || /聯動/.test(b.nameZh || '')) return true;
    // 名稱沒寫聯動的限定池：pickup 多數為同系列聯動型角色也算
    // （常駐池不算，塔扭蛋會長期放舊聯動角色）。
    if (/常時/.test(b.periodJa || '') || !byDex) return false;
    var resolved = 0, collabCount = 0, series = {};
    pickupDexesOf(b).forEach(function (dex) {
      var c = byDex[dex];
      if (!c) return;
      resolved++;
      if (c.series && (c.typesZh || []).indexOf('聯動') >= 0) {
        collabCount++;
        series[c.series] = true;
      }
    });
    return Object.keys(series).length > 0 && collabCount >= 3 &&
      collabCount * 2 >= resolved;
  }
  function collabLabel(b) {
    var zh = String((b && b.nameZh) || '')
      .replace(/聯動(轉蛋|扭蛋|ガチャ)?(第[0-9０-９一二三四五六七八九十]+[彈弾])?/g, '')
      .replace(/[・\s]+$/g, '').trim();
    if (zh) return zh;
    var ja = String((b && b.nameJa) || '')
      .replace(/コラボ(ガチャ)?(第[0-9０-９]+[彈弾])?/g, '').trim();
    return ja || '聯動';
  }
  function isCollabActive(b, now, byDex) {
    if (!isCollabBanner(b, byDex)) return false;
    var t = now == null ? Date.now() : now;
    if (b.startsAt != null && b.startsAt > t) return false; // 尚未開始不顯示
    var endsAt = bannerEndsAt(b, t);
    return endsAt == null || endsAt > t;
  }
  // 回傳進行中聯動清單（同聯動多彈合併）：[{id,label,tabLabel,banners,series,pickupDexes,endsAt}]
  function activeCollabs(data, now) {
    var byDex = {};
    ((data && data.characters) || []).forEach(function (c) { byDex[c.dexNo] = c; });
    var allBanners = (data && data.gacha && data.gacha.banners) || [];
    var t = now == null ? Date.now() : now;
    // Muse 版偵測結果（exportgacha 的 collab）優先：名稱對得上池子才用，
    // 且仍以本機時間檢查未開始／已結束，舊快取不會把結束的分頁留著。
    var synced = data && data.gacha && data.gacha.collab;
    if (synced && (synced.bannerNamesJa || []).length) {
      var matched = allBanners.filter(function (b) {
        return synced.bannerNamesJa.indexOf(b.nameJa) >= 0 &&
          !(b.startsAt != null && b.startsAt > t) &&
          (bannerEndsAt(b, t) == null || bannerEndsAt(b, t) > t);
      });
      if (matched.length) {
        var label = synced.titleZh || synced.titleJa || '聯動';
        var pickupDexes = [];
        matched.forEach(function (b) {
          pickupDexesOf(b).forEach(function (dex) {
            if (pickupDexes.indexOf(dex) < 0) pickupDexes.push(dex);
          });
        });
        return [{ id: label, label: label, tabLabel: label + ' 聯動',
                  banners: matched, series: synced.series || [],
                  pickupDexes: pickupDexes, endsAt: synced.endsAt || null }];
      }
      return [];
    }
    var banners = allBanners.filter(function (b) {
      return isCollabActive(b, now, byDex);
    });
    var groups = {}, order = [];
    banners.forEach(function (b) {
      var label = collabLabel(b);
      if (!groups[label]) {
        groups[label] = { id: label, label: label, tabLabel: label + ' 聯動',
                          banners: [], series: [], pickupDexes: [], endsAt: null };
        order.push(label);
      }
      var g = groups[label];
      g.banners.push(b);
      if (b.endsAt != null) g.endsAt = g.endsAt == null ? b.endsAt : Math.max(g.endsAt, b.endsAt);
      (b.pickups || []).forEach(function (p) {
        [p.character, p.maxForm].concat(p.evolved || []).forEach(function (x) {
          var dex = x && x.dexNo;
          if (!dex) return;
          if (g.pickupDexes.indexOf(dex) < 0) g.pickupDexes.push(dex);
          var c = byDex[dex];
          if (c && c.series && g.series.indexOf(c.series) < 0) g.series.push(c.series);
        });
      });
    });
    return order.map(function (k) { return groups[k]; });
  }
  // 聯動角色：同系列（歷史聯動角色全留）＋本期 pickup
  function collabCharacters(data, collab) {
    if (!data || !collab) return [];
    var dexes = {};
    (collab.pickupDexes || []).forEach(function (d) { dexes[d] = true; });
    return (data.characters || []).filter(function (c) {
      return dexes[c.dexNo] || (c.series && (collab.series || []).indexOf(c.series) >= 0);
    }).sort(function (a, b) { return (b.rating || 0) - (a.rating || 0) || b.dexNo - a.dexNo; });
  }

  // Pickup 排序：依進化後 ★7（maxForm，否則 character）評價高→低，全部顯示不截斷
  function pickupRating(p) {
    if (!p) return 0;
    if (p.maxForm && p.maxForm.rating != null) return p.maxForm.rating;
    if (p.character && p.character.rating != null) return p.character.rating;
    return 0;
  }
  function sortPickups(pickups) {
    return (pickups || []).slice().sort(function (a, b) {
      return pickupRating(b) - pickupRating(a);
    });
  }

  // 詳情形態關係（與 Muse 版 formRelation 同規則）：依各形態取得方式判斷，
  // 不用編號順序猜。全部極幻進化＝分歧；一基礎＋一極幻＝進化前後；
  // 一基礎＋多極幻＝分歧進化；資料不足＝中性「形態 N」，不標進化前／後。
  // forms: [{dexNo, obtain, ...}] → {kind, title, note, ordered:[{dexNo,label}]}
  function formRelation(forms) {
    forms = forms || [];
    function isEvolved(f) { return (f.obtain || '').indexOf('極幻進化') >= 0; }
    var evolved = forms.filter(isEvolved);
    var bases = forms.filter(function (f) { return f.obtain && !isEvolved(f); });
    var unknown = forms.filter(function (f) { return !f.obtain; });
    var switchNote = '點任一形態，下面的評價、能力、推薦ソウル與技能會跟著切換，不用跳出去搜尋。評價來源：GameWith。';
    function numbered(list, prefix) {
      return list.map(function (f, i) { return { dexNo: f.dexNo, label: prefix + ' ' + (i + 1) }; });
    }
    if (!unknown.length && !bases.length && evolved.length >= 2) {
      return { kind: 'branch',
        title: evolved.length === 2 ? '兩種極幻進化' : evolved.length + ' 種極幻進化',
        note: '這' + (evolved.length === 2 ? '兩' : evolved.length) +
          '種都是極幻進化後的形態（分歧進化），不是進化前／進化後。' + switchNote,
        ordered: numbered(evolved, '極幻進化') };
    }
    if (!unknown.length && bases.length === 1 && evolved.length === 1) {
      return { kind: 'beforeAfter', title: '進化前後對照',
        note: '點進化前／進化後，下面的評價、能力、推薦ソウル與技能會跟著切換，不用跳出去搜尋。評價來源：GameWith。',
        ordered: [{ dexNo: bases[0].dexNo, label: '進化前' },
                  { dexNo: evolved[0].dexNo, label: '進化後' }] };
    }
    if (!unknown.length && bases.length === 1 && evolved.length > 1) {
      return { kind: 'diverge', title: '極幻進化分歧',
        note: '進化前可分歧極幻進化成 ' + evolved.length + ' 種形態。' + switchNote,
        ordered: [{ dexNo: bases[0].dexNo, label: '進化前' }]
          .concat(numbered(evolved, '極幻進化')) };
    }
    return { kind: 'neutral', title: '形態對照',
      note: '取得方式資料不足以確認進化關係，所以不標進化前／進化後。' + switchNote,
      ordered: numbered(forms, '形態') };
  }

  // 塔適正角色：該屬性 ★7 評價前列（與 Muse 版 topByElement 同：前 6 位）
  function topByElement(chars, element, limit) {
    return (chars || []).filter(function (c) {
      return c.mainElement === element && c.rating != null;
    }).sort(function (a, b) {
      return b.rating - a.rating || a.dexNo - b.dexNo;
    }).slice(0, limit || 6);
  }

  // HELL 適正隊長：leadersJa 以／分隔、可能帶「技能：」等前綴與
  // 「（GameWith 點名）」後綴；以日文名精確配對，找不到再以包含配對，
  // 配不到的不編造（介面保留日文原名文字）。
  function matchLeaders(chars, leadersJa) {
    if (!leadersJa) return [];
    var out = [], seen = {};
    String(leadersJa).split('／').forEach(function (raw) {
      var name = raw.replace(/^[^：]*：/, '')
        .replace(/（GameWith[^）]*）/g, '').trim();
      if (!name) return;
      var m = (chars || []).find(function (c) { return c.nameJa === name; }) ||
              (chars || []).find(function (c) {
                return c.nameJa && c.nameJa.indexOf(name) >= 0; });
      if (m && !seen[m.dexNo]) { seen[m.dexNo] = true; out.push(m); }
    });
    return out;
  }

  var api = { ratingClass: ratingClass, matchesQuery: matchesQuery,
              pickupRating: pickupRating, sortPickups: sortPickups,
              formRelation: formRelation, topByElement: topByElement,
              matchLeaders: matchLeaders,
              filterCharacters: filterCharacters, gachaLabel: gachaLabel,
              gachaTargetDex: gachaTargetDex, isBannerActive: isBannerActive,
              splitBanners: splitBanners, isCollabBanner: isCollabBanner,
              collabLabel: collabLabel, isCollabActive: isCollabActive,
              activeCollabs: activeCollabs, collabCharacters: collabCharacters };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PokodanLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
