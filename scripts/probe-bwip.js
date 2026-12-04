// Probe bwip-js raw() output shapes in detail.
const bwipjs = require('bwip-js/node');

function show(name, bcid, text, opts) {
  try {
    const arr = bwipjs.raw(bcid, text, opts);
    const r = arr[0];
    console.log('=== ' + name + ' === keys:', Object.keys(r).join(','));
    for (const k of Object.keys(r)) {
      const v = r[k];
      if (Array.isArray(v)) {
        if (v.length <= 12) console.log(' ', k, '=', JSON.stringify(v));
        else console.log(' ', k, 'len=' + v.length, 'first12 =', JSON.stringify(v.slice(0, 12)));
      } else if (typeof v === 'object' && v !== null) {
        console.log(' ', k, '=', JSON.stringify(v).slice(0, 300));
      } else {
        console.log(' ', k, '=', v);
      }
    }
  } catch (e) {
    console.log('=== ' + name + ' === ERROR: ' + e.message);
  }
}

show('ean13', 'ean13', '5901234123457', {});
show('ean13-guard-bbs', 'ean13', '5901234123457', {});
show('upca', 'upca', '036000291452', {});
show('upce', 'upce', '04252614', {});
show('itf14', 'itf14', '12345678901231', {});
show('code39', 'code39', 'PART-4711', {});
show('qrcode', 'qrcode', 'HELLO', { eclevel: 'M' });
show('datamatrix', 'datamatrix', 'HELLO', {});
show('pdf417', 'pdf417', 'HELLO', { eclevel: 5 });
show('gs1-128', 'gs1-128', '(01)09506000134352(10)ABC123', { parsefnc: true });
show('gs1dm', 'gs1datamatrix', '(01)09506000134352(10)ABC123', { parsefnc: true });
