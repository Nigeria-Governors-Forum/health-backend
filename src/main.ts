import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.useGlobalPipes(new ValidationPipe());
  app.setGlobalPrefix('api/v1');
  // app.enableCors({
  //   origin: true,
  //   methods: '*',
  //   allowedHeaders: '*',
  //   credentials: true,
  // });
  // await app.listen(process.env.PORT ?? 5000);

  app.enableCors({
    origin: [
      'http://192.168.10.155:3000',
      'http://192.168.223.177:3000',
      'http://localhost:3000',
    ],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
  });
  const port = process.env.PORT || 7200;

  await app.listen(port, '0.0.0.0');

  console.log(`Backend running at http://localhost:${port}`);
  console.log(`Network access: http://192.168.10.175:${port}`);

}
bootstrap();
