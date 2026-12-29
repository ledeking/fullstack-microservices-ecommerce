import amqp, { type Channel, type ChannelModel, type ConsumeMessage } from "amqplib";
import { v4 as uuid } from "uuid";
import { EXCHANGE, type DomainEvent, type RoutingKey } from "./events.js";
import { requiredEnv } from "./env.js";
import type { Logger } from "./logger.js";

export interface Broker {
  connection: ChannelModel;
  channel: Channel;
  publish: <T>(type: RoutingKey, payload: T, correlationId?: string) => Promise<DomainEvent<T>>;
  subscribe: (
    queue: string,
    keys: RoutingKey[],
    handler: (event: DomainEvent, raw: ConsumeMessage) => Promise<void>
  ) => Promise<void>;
  close: () => Promise<void>;
}

export async function connectBroker(logger: Logger, attempts = 30): Promise<Broker> {
  const url = requiredEnv("RABBITMQ_URL", "amqp://commerce:commerce@localhost:5672");
  let lastError: unknown;

  for (let i = 0; i < attempts; i += 1) {
    try {
      const connection = await amqp.connect(url);
      const channel = await connection.createChannel();
      await channel.assertExchange(EXCHANGE, "topic", { durable: true });
      await channel.prefetch(10);

      const publish = async <T>(type: RoutingKey, payload: T, correlationId?: string) => {
        const event: DomainEvent<T> = {
          id: uuid(),
          type,
          occurredAt: new Date().toISOString(),
          correlationId: correlationId ?? uuid(),
          payload,
        };
        channel.publish(EXCHANGE, type, Buffer.from(JSON.stringify(event)), {
          persistent: true,
          contentType: "application/json",
          messageId: event.id,
          correlationId: event.correlationId,
        });
        logger.info("event.published", { type, eventId: event.id, correlationId: event.correlationId });
        return event;
      };

      const subscribe = async (
        queue: string,
        keys: RoutingKey[],
        handler: (event: DomainEvent, raw: ConsumeMessage) => Promise<void>
      ) => {
        await channel.assertQueue(queue, { durable: true });
        for (const key of keys) {
          await channel.bindQueue(queue, EXCHANGE, key);
        }
        await channel.consume(queue, async (msg) => {
          if (!msg) return;
          try {
            const event = JSON.parse(msg.content.toString()) as DomainEvent;
            await handler(event, msg);
            channel.ack(msg);
          } catch (error) {
            logger.error("event.handler_failed", {
              queue,
              error: error instanceof Error ? error.message : String(error),
            });
            channel.nack(msg, false, true);
          }
        });
        logger.info("event.subscribed", { queue, keys });
      };

      const close = async () => {
        await channel.close();
        await connection.close();
      };

      logger.info("broker.connected");
      return { connection, channel, publish, subscribe, close };
    } catch (error) {
      lastError = error;
      logger.warn("broker.retry", { attempt: i + 1 });
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  throw lastError;
}
