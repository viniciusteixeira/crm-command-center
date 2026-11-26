import { pino } from 'pino';
import { env } from './env';

export const logger = pino({
  level: env.NODE_ENV === 'production' ? 'info' : 'debug',
  transport:
    env.NODE_ENV === 'production'
      ? undefined
      : {
          target: 'pino-pretty',
          options: { colorize: true, translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname' },
        },
  // nunca logar segredos
  redact: {
    paths: ['*.token', '*.password', '*.pass', '*.configEnc', '*.private_key', 'req.headers.authorization'],
    censor: '***',
  },
});
