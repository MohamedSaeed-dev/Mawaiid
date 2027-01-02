import {
  Body,
  Controller,
  Post,
  SerializeOptions,
  UseGuards,
} from '@nestjs/common';
import { AdminGuard } from '../../../core/auth/guards/admin.guard';
import {
  createResourceSchema,
  type CreateResourceDto,
} from '../dtos/create-resource.dto';
import {
  resourceResponseSchema,
  type ResourceResponseDto,
} from '../dtos/resource-response.dto';
import { ResourcesService } from '../services/resources.service';

@Controller('resources')
export class ResourcesController {
  constructor(private readonly resources: ResourcesService) {}

  @Post()
  @UseGuards(AdminGuard)
  @SerializeOptions({ schema: resourceResponseSchema })
  async create(
    @Body({ schema: createResourceSchema }) body: CreateResourceDto,
  ): Promise<ResourceResponseDto> {
    return this.resources.create(body);
  }
}
