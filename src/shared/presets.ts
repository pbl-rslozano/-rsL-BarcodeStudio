/**
 * Presets for common uses. Each preset sets symbology, data and options.
 */
import type { SymbologyId, BarcodeOptions } from './types';
import { defaultOptionsFor } from './symbologies';

export interface Preset {
  id: string;
  name: string;
  description: string;
  symbology: SymbologyId;
  data: string;
  options: Partial<BarcodeOptions>;
}

export const PRESETS: Preset[] = [
  {
    id: 'retail-ean13',
    name: 'Retail packaging (EAN-13)',
    description: 'EAN-13 at 80% magnification (0.264 mm module), 80% of nominal height — the standard retail scan size.',
    symbology: 'ean13',
    data: '590123412345',
    options: {
      moduleWidthMm: 0.264,
      heightMm: 18.28,
      quietZoneModules: 11,
      showText: true,
      textHeightMm: 2.2,
    },
  },
  {
    id: 'carton-itf14',
    name: 'Carton label (ITF-14)',
    description: 'ITF-14 with bearer bars at 1.016 mm modules for corrugated cartons.',
    symbology: 'itf14',
    data: '1234567890123',
    options: {
      moduleWidthMm: 1.016,
      heightMm: 32.0,
      quietZoneModules: 10,
      showText: true,
      textHeightMm: 3.6,
    },
  },
  {
    id: 'shipping-gs1128',
    name: 'Shipping label (GS1-128)',
    description: 'GS1-128 with SSCC (00) for logistics units.',
    symbology: 'gs1-128',
    data: '(00)123456789012345675',
    options: {
      moduleWidthMm: 0.495,
      heightMm: 32.0,
      quietZoneModules: 10,
      showText: true,
      textHeightMm: 3.0,
    },
  },
  {
    id: 'qr-web',
    name: 'QR code (web link)',
    description: 'QR Code, 25 mm square, medium error correction.',
    symbology: 'qrcode',
    data: 'https://example.com/product/12345',
    options: {
      moduleWidthMm: 0.6,
      quietZoneModules: 4,
      quietZoneTopBottomModules: 4,
      ecLevel: 'M',
    },
  },
  {
    id: 'product-dm',
    name: 'Part marking (Data Matrix)',
    description: 'Data Matrix ECC 200, compact size for small parts.',
    symbology: 'datamatrix',
    data: 'SN-88234-2026-A',
    options: {
      moduleWidthMm: 0.4,
      quietZoneModules: 1,
      quietZoneTopBottomModules: 1,
    },
  },
  {
    id: 'gs1-dm-healthcare',
    name: 'Healthcare GS1 DataMatrix',
    description: 'GS1 DataMatrix with GTIN (01), expiry (17) and lot (10).',
    symbology: 'gs1datamatrix',
    data: '(01)09506000134352(17)261231(10)ABC123',
    options: {
      moduleWidthMm: 0.35,
      quietZoneModules: 1,
      quietZoneTopBottomModules: 1,
    },
  },
];
