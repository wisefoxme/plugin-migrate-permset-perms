/**
 * Operations applied to one Layout metadata file.
 */

import type { LayoutPosition } from './layoutSpec.js';

export type LayoutFileOperation =
  | {
      kind: 'upsert';
      fieldApiName: string;
      referenceFieldApiName: string;
      at: LayoutPosition;
      readOnly: boolean;
      required: boolean;
    }
  | { kind: 'remove'; fieldApiName: string };
