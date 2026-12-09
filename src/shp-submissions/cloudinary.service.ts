import {
  Injectable,
  InternalServerErrorException,
  BadGatewayException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

export interface CloudinaryUploadResult {
  url: string;
  publicId: string;
  resourceType: string;
  bytes: number;
}

@Injectable()
export class CloudinaryService {
  private readEnvFallback(): Record<string, string> {
    const out: Record<string, string> = {};
    try {
      const envPath = path.resolve(process.cwd(), '.env');
      if (!fs.existsSync(envPath)) return out;
      const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) continue;
        const k = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        out[k] = val;
      }
    } catch {
      // Ignore fallback file read errors
    }
    return out;
  }

  private resolveCredentials(): {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
  } {
    const fallback =
      !process.env.CLOUDINARY_CLOUD_NAME ||
      !process.env.CLOUDINARY_API_KEY ||
      !process.env.CLOUDINARY_API_SECRET
        ? this.readEnvFallback()
        : {};

    let cloudName =
      process.env.CLOUDINARY_CLOUD_NAME || fallback.CLOUDINARY_CLOUD_NAME || '';
    let apiKey =
      process.env.CLOUDINARY_API_KEY || fallback.CLOUDINARY_API_KEY || '';
    let apiSecret =
      process.env.CLOUDINARY_API_SECRET || fallback.CLOUDINARY_API_SECRET || '';

    const cloudinaryUrl =
      process.env.CLOUDINARY_URL || fallback.CLOUDINARY_URL || '';
    if ((!cloudName || !apiKey || !apiSecret) && cloudinaryUrl) {
      const match = cloudinaryUrl.match(
        /^cloudinary:\/\/([^:]+):([^@]+)@([^/?#]+)/i,
      );
      if (match) {
        apiKey = apiKey || decodeURIComponent(match[1]);
        apiSecret = apiSecret || decodeURIComponent(match[2]);
        cloudName = cloudName || decodeURIComponent(match[3]);
      }
    }

    if (!cloudName || !apiKey || !apiSecret) {
      throw new InternalServerErrorException(
        'Cloudinary credentials are not configured on the server.',
      );
    }

    return { cloudName, apiKey, apiSecret };
  }

  async uploadFile(params: {
    buffer: Buffer;
    originalName: string;
    mimeType?: string;
    state: string;
    year: number;
    segment?: string;
  }): Promise<CloudinaryUploadResult> {
    const { cloudName, apiKey, apiSecret } = this.resolveCredentials();
    const timestamp = Math.floor(Date.now() / 1000);
    const folder = 'health';
    void params.state;
    void params.year;
    void params.segment;

    const signaturePayload = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
    const signature = crypto
      .createHash('sha1')
      .update(signaturePayload)
      .digest('hex');

    const form = new FormData();
    const blob = new Blob([new Uint8Array(params.buffer)], {
      type: params.mimeType || 'application/octet-stream',
    });
    form.append('file', blob, params.originalName);
    form.append('api_key', apiKey);
    form.append('timestamp', String(timestamp));
    form.append('folder', folder);
    form.append('signature', signature);

    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/auto/upload`,
      {
        method: 'POST',
        body: form,
      },
    );

    const data = (await response.json().catch(() => null)) as any;
    if (!response.ok || !data?.secure_url) {
      const reason = data?.error?.message || `HTTP ${response.status}`;
      throw new BadGatewayException(`Cloudinary upload failed: ${reason}`);
    }

    return {
      url: String(data.secure_url),
      publicId: String(data.public_id || ''),
      resourceType: String(data.resource_type || 'auto'),
      bytes: Number(data.bytes || params.buffer.length),
    };
  }
}
