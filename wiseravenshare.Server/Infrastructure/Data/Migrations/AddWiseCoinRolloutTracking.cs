// Wiseravenshare.Server/Infrastructure/Data/Migrations/AddWiseCoinRolloutTracking.cs
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Wiseravenshare.Server.Infrastructure.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddWiseCoinRolloutTracking : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Idempotent — safe to run even if the columns already exist.
            migrationBuilder.Sql(@"
                ALTER TABLE app_data.""WiseCoins""
                    ADD COLUMN IF NOT EXISTS ""HasReceivedInitialAllocation"" boolean NOT NULL DEFAULT false;
                ALTER TABLE app_data.""WiseCoins""
                    ADD COLUMN IF NOT EXISTS ""InitialAllocationDate"" timestamp with time zone NULL;
                ALTER TABLE app_data.""WiseCoins""
                    ADD COLUMN IF NOT EXISTS ""InitialAllocationAmount"" numeric NOT NULL DEFAULT 0;
                CREATE INDEX IF NOT EXISTS ""IX_WiseCoins_HasReceivedInitialAllocation""
                    ON app_data.""WiseCoins""(""HasReceivedInitialAllocation"");
            ");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(@"
                DROP INDEX IF EXISTS app_data.""IX_WiseCoins_HasReceivedInitialAllocation"";
                ALTER TABLE app_data.""WiseCoins"" DROP COLUMN IF EXISTS ""HasReceivedInitialAllocation"";
                ALTER TABLE app_data.""WiseCoins"" DROP COLUMN IF EXISTS ""InitialAllocationDate"";
                ALTER TABLE app_data.""WiseCoins"" DROP COLUMN IF EXISTS ""InitialAllocationAmount"";
            ");
        }
    }
}
