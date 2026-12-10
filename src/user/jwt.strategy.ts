import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Request } from 'express';

export const AUTH_COOKIE_NAME = 'ngf_access_token';

function extractJwtFromCookieOrHeader(req: Request): string | null {
  const cookieHeader = req?.headers?.cookie;
  if (cookieHeader) {
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const name = part.slice(0, idx).trim();
      if (name === AUTH_COOKIE_NAME) {
        const val = part.slice(idx + 1).trim();
        if (val) return decodeURIComponent(val);
      }
    }
  }
  return ExtractJwt.fromAuthHeaderAsBearerToken()(req);
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: extractJwtFromCookieOrHeader,
      ignoreExpiration: false,
      secretOrKey: process.env.JWT_SECRET || 'supersecretkey1234567890',
    });
  }

  async validate(payload: any) {
    return {
      id: payload.sub,
      email: payload.email,
      username: payload.username,
      role: payload.role,
      state: payload.state,
      organization: payload.organization ?? null,
      assignedSections: Array.isArray(payload.assignedSections)
        ? payload.assignedSections
        : [],
    };
  }
}
