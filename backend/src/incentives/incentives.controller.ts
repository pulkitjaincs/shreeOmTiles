import {
  Body,
  Controller,
  Get,
  Post,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { IncentivesService } from './incentives.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { Role } from '@prisma/client';
import type { RequestWithUser } from '../common/interfaces/request-with-user.interface';
import { UpdateIncentiveConfigDto } from './dto/incentive-config.dto';
import { RecordIncentivePayoutDto } from './dto/record-payout.dto';

@Controller('incentives')
@UseGuards(JwtAuthGuard, RolesGuard)
export class IncentivesController {
  constructor(private readonly incentivesService: IncentivesService) {}

  @Get('summary')
  @Roles(Role.OWNER, Role.ADMIN, Role.ACCOUNTANT, Role.SALESMAN)
  getSummary(
    @Query('month') month: string | undefined,
    @Query('preset') preset: string | undefined,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Request() req: RequestWithUser,
  ) {
    return this.incentivesService.getSummary(
      { month, preset, from, to },
      req.user,
    );
  }

  @Put('config')
  @Roles(Role.OWNER, Role.ADMIN)
  updateConfig(@Body() dto: UpdateIncentiveConfigDto) {
    return this.incentivesService.updateConfig(dto);
  }

  @Post('payout')
  @Roles(Role.OWNER, Role.ADMIN, Role.ACCOUNTANT)
  recordPayout(
    @Body() dto: RecordIncentivePayoutDto,
    @Request() req: RequestWithUser,
  ) {
    return this.incentivesService.recordPayout(dto, req.user.id);
  }
}
