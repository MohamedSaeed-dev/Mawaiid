/** The Kafka brokers in docker-compose.yml. */
export function testKafkaBrokers(): string[] {
  const brokers = process.env['KAFKA_BROKERS'];
  if (!brokers) {
    throw new Error('KAFKA_BROKERS is not set: copy .env.example to .env');
  }
  return brokers.split(',');
}
