import { z } from 'zod';

export const SelectionSchema = z.strictObject({
  bulletIds: z.array(z.string()).max(40),
});

export type Selection = z.infer<typeof SelectionSchema>;
