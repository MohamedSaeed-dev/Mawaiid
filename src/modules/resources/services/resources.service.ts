import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/services/prisma.service';
import type { CreateResourceDto } from '../dtos/create-resource.dto';
import type { Resource } from '../types/resource.type';

@Injectable()
export class ResourcesService {
  constructor(private readonly prisma: PrismaService) {}

  async create({
    name,
    priceMinor,
    currency,
  }: CreateResourceDto): Promise<Resource> {
    return this.prisma.client.orm.public.Resource.create({
      name,
      priceMinor,
      currency,
    });
  }
}
