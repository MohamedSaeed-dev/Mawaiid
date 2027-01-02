import {
  CurrentSession,
  CurrentUser,
  Public,
  type SessionRecord,
} from '@nestjs/authentication';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  SerializeOptions,
  UseFilters,
} from '@nestjs/common';
import type { SignedInUser } from '../../../core/auth/types/signed-in-user.type';
import {
  signInResponseSchema,
  type SignInResponseDto,
} from '../dtos/sign-in-response.dto';
import { signInSchema, type SignInDto } from '../dtos/sign-in.dto';
import { signOutResponseSchema } from '../dtos/sign-out-response.dto';
import { signUpSchema, type SignUpDto } from '../dtos/sign-up.dto';
import {
  userResponseSchema,
  type UserResponseDto,
} from '../dtos/user-response.dto';
import { UserErrorFilter } from '../filters/user-error.filter';
import { SignInService } from '../services/sign-in.service';
import { UsersService } from '../services/users.service';

@Controller('auth')
@UseFilters(UserErrorFilter)
export class AuthController {
  constructor(
    private readonly users: UsersService,
    private readonly signIns: SignInService,
  ) {}

  @Post('sign-up')
  @Public()
  @SerializeOptions({ schema: userResponseSchema })
  async signUp(
    @Body({ schema: signUpSchema }) body: SignUpDto,
  ): Promise<UserResponseDto> {
    return this.users.create(body);
  }

  @Post('sign-in')
  @Public()
  @HttpCode(HttpStatus.OK)
  // Nothing between here and the client may keep a copy of the token.
  @Header('Cache-Control', 'no-store')
  @SerializeOptions({ schema: signInResponseSchema })
  async signIn(
    @Body({ schema: signInSchema }) body: SignInDto,
  ): Promise<SignInResponseDto> {
    return this.signIns.signIn(body);
  }

  @Post('sign-out')
  @HttpCode(HttpStatus.OK)
  @SerializeOptions({ schema: signOutResponseSchema })
  async signOut(@CurrentSession() session: SessionRecord): Promise<null> {
    await this.signIns.signOut(session);
    return null;
  }

  @Get('me')
  @SerializeOptions({ schema: userResponseSchema })
  me(@CurrentUser() user: SignedInUser): UserResponseDto {
    return user;
  }
}
