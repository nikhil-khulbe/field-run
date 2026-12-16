import type { LoginResponse, SessionUser } from '@fieldrun/shared';
import bcrypt from 'bcryptjs';
import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { config } from './config';
import { HttpError } from './errors';
import { User } from './models';

interface TokenClaims {
  sub: string;
  typ: 'access' | 'refresh';
  role: SessionUser['role'];
  /** The demo sandbox, if any. */
  ws?: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: string;
      workspace?: string;
    }
  }
}

export function issueTokens(user: SessionUser, workspace?: string): LoginResponse {
  const sign = (typ: TokenClaims['typ'], expiresIn: '15m' | '30d') =>
    jwt.sign({ typ, role: user.role, ws: workspace }, config.JWT_SECRET, {
      subject: user.id,
      expiresIn,
    });
  return { accessToken: sign('access', '15m'), refreshToken: sign('refresh', '30d'), user };
}

function readToken(token: string, typ: TokenClaims['typ']): TokenClaims {
  try {
    const claims = jwt.verify(token, config.JWT_SECRET, {
      algorithms: ['HS256'],
    }) as unknown as TokenClaims;
    if (claims.typ === typ) return claims;
  } catch {
    // Expired or forged tokens get the same answer as the wrong kind of token.
  }
  throw new HttpError(401, 'UNAUTHORIZED');
}

export async function login(email: string, password: string): Promise<LoginResponse> {
  const user = await User.findOne({ email: email.toLowerCase() }).lean();
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new HttpError(401, 'BAD_CREDENTIALS');
  }
  return issueTokens({ id: String(user._id), email: user.email, role: user.role }, user.workspace);
}

export async function refresh(refreshToken: string): Promise<LoginResponse> {
  const claims = readToken(refreshToken, 'refresh');
  const user = await User.findById(claims.sub).lean();
  if (!user) throw new HttpError(401, 'UNAUTHORIZED');
  return issueTokens({ id: String(user._id), email: user.email, role: user.role }, user.workspace);
}

export function requireRole(role: SessionUser['role']): RequestHandler {
  return (req, _res, next) => {
    const header = req.headers.authorization ?? '';
    const claims = readToken(header.replace(/^Bearer /i, ''), 'access');
    if (claims.role !== role) throw new HttpError(403, 'FORBIDDEN');
    req.userId = claims.sub;
    req.workspace = claims.ws;
    next();
  };
}
