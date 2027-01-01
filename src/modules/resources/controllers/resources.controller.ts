import { Body, Controller, Post, SerializeOptions } from '@nestjs/common';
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
  @SerializeOptions({ schema: resourceResponseSchema })
  async create(
    @Body({ schema: createResourceSchema }) body: CreateResourceDto,
  ): Promise<ResourceResponseDto> {
    return this.resources.create(body);
  }
}
