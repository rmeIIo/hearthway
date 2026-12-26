import { en } from './en';

export type MessageKey = keyof typeof en;

export const t = (key: MessageKey): string => en[key];
