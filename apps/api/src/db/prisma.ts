import '../config/env'; // garante DATABASE_URL derivada das POSTGRES_* antes do client
import { PrismaClient } from '@prisma/client';

export const prisma = new PrismaClient({
  log: ['warn', 'error'],
});
