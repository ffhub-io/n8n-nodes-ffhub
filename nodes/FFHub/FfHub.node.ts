import type {
  IExecuteFunctions,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
  IHttpRequestMethods,
  IDataObject,
  JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError, sleep } from 'n8n-workflow';

// Sent on every request so FFHub can tell this node apart from n8n's generic
// HTTP Request node (which sends "n8n"). Bump together with package.json.
const USER_AGENT = 'n8n-nodes-ffhub/1.0.0';

// Early n8n 1.x releases use 'main' but do not export NodeConnectionTypes.
const mainConnection = NodeConnectionTypes?.Main ?? 'main';

export class FfHub implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'FFHub',
    name: 'ffHub',
    icon: 'file:ffhub.svg',
    group: ['transform'],
    version: 1,
    subtitle: '={{$parameter["operation"]}}',
    description: 'FFHub - Cloud FFmpeg transcoding service',
    defaults: {
      name: 'FFHub',
    },
    usableAsTool: true,
    inputs: [mainConnection],
    outputs: [mainConnection],
    credentials: [
      {
        name: 'ffhubApi',
        required: true,
      },
    ],
    properties: [
      // 操作选择
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        options: [
          {
            name: 'Create Task',
            value: 'createTask',
            description: 'Create a new FFmpeg transcoding task',
            action: 'Create a transcoding task',
          },
          {
            name: 'Get Task',
            value: 'getTask',
            description: 'Get task status and result',
            action: 'Get task status',
          },
          {
            name: 'List Tasks',
            value: 'listTasks',
            description: 'List all tasks',
            action: 'List all tasks',
          },
          {
            name: 'Wait for Completion',
            value: 'waitForCompletion',
            description: 'Wait until task completes or fails',
            action: 'Wait for task completion',
          },
        ],
        default: 'createTask',
      },

      // ========== Create Task 参数 ==========
      {
        displayName: 'FFmpeg Command',
        name: 'command',
        type: 'string',
        typeOptions: {
          rows: 4,
        },
        default: '',
        required: true,
        displayOptions: {
          show: {
            operation: ['createTask'],
          },
        },
        placeholder: 'ffmpeg -i https://example.com/video.mp4 -c:v libx264 output.mp4',
        description: 'Full FFmpeg command. Input files must be accessible URLs.',
      },
      {
        displayName: 'Options',
        name: 'options',
        type: 'collection',
        placeholder: 'Add Option',
        default: {},
        displayOptions: {
          show: {
            operation: ['createTask'],
          },
        },
        options: [
          {
            displayName: 'Webhook URL',
            name: 'webhook',
            type: 'string',
            default: '',
            description: 'URL to receive a callback when task completes',
          },
          {
            displayName: 'Include Metadata',
            name: 'withMetadata',
            type: 'boolean',
            default: false,
            description: 'Whether to include ffprobe metadata for output files',
          },
        ],
      },

      // ========== Get Task 参数 ==========
      {
        displayName: 'Task ID',
        name: 'taskId',
        type: 'string',
        default: '',
        required: true,
        displayOptions: {
          show: {
            operation: ['getTask', 'waitForCompletion'],
          },
        },
        description: 'The ID of the task to retrieve',
      },

      // ========== Wait for Completion 参数 ==========
      {
        displayName: 'Polling Interval (Seconds)',
        name: 'pollingInterval',
        type: 'number',
        default: 5,
        displayOptions: {
          show: {
            operation: ['waitForCompletion'],
          },
        },
        description: 'How often to check task status',
      },
      {
        displayName: 'Timeout (Seconds)',
        name: 'timeout',
        type: 'number',
        default: 600,
        displayOptions: {
          show: {
            operation: ['waitForCompletion'],
          },
        },
        description: 'Maximum time to wait for task completion (0 = no limit)',
      },

      // ========== List Tasks 参数 ==========
      {
        displayName: 'Filters',
        name: 'filters',
        type: 'collection',
        placeholder: 'Add Filter',
        default: {},
        displayOptions: {
          show: {
            operation: ['listTasks'],
          },
        },
        options: [
          {
            displayName: 'Status',
            name: 'status',
            type: 'options',
            options: [
              { name: 'All', value: '' },
              { name: 'Failed', value: 'failed' },
              { name: 'Pending', value: 'pending' },
              { name: 'Running', value: 'running' },
              { name: 'Succeeded', value: 'succeeded' },
            ],
            default: '',
            description: 'Filter by task status',
          },
          {
            displayName: 'Limit',
            name: 'limit',
            type: 'number',
            typeOptions: { minValue: 1, maxValue: 100 },
            default: 50,
            description: 'Max number of results to return',
          },
          {
            displayName: 'Offset',
            name: 'offset',
            type: 'number',
            default: 0,
            description: 'Number of tasks to skip',
          },
        ],
      },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const returnData: INodeExecutionData[] = [];
    const credentials = await this.getCredentials('ffhubApi');
    const baseUrl = credentials.baseUrl as string;

    for (let i = 0; i < items.length; i++) {
      try {
        const operation = this.getNodeParameter('operation', i) as string;
        let responseData: IDataObject = {};

        if (operation === 'createTask') {
          // 创建转码任务
          const command = this.getNodeParameter('command', i) as string;
          const options = this.getNodeParameter('options', i, {}) as {
            webhook?: string;
            withMetadata?: boolean;
          };

          responseData = await this.helpers.httpRequestWithAuthentication.call(
            this,
            'ffhubApi',
            {
              method: 'POST' as IHttpRequestMethods,
              url: `${baseUrl}/tasks`,
              body: {
                command,
                webhook: options.webhook || undefined,
                with_metadata: options.withMetadata || false,
              },
              headers: { 'User-Agent': USER_AGENT },
              json: true,
            },
          );
        } else if (operation === 'getTask') {
          // 获取任务状态
          const taskId = this.getNodeParameter('taskId', i) as string;

          responseData = await this.helpers.httpRequestWithAuthentication.call(
            this,
            'ffhubApi',
            {
              method: 'GET' as IHttpRequestMethods,
              url: `${baseUrl}/tasks/${taskId}`,
              headers: { 'User-Agent': USER_AGENT },
              json: true,
            },
          );
        } else if (operation === 'waitForCompletion') {
          // 等待任务完成
          const taskId = this.getNodeParameter('taskId', i) as string;
          const pollingInterval = this.getNodeParameter('pollingInterval', i) as number;
          const timeout = this.getNodeParameter('timeout', i) as number;

          const startTime = Date.now();
          const timeoutMs = timeout * 1000;

          while (true) {
            responseData = await this.helpers.httpRequestWithAuthentication.call(
              this,
              'ffhubApi',
              {
                method: 'GET' as IHttpRequestMethods,
                url: `${baseUrl}/tasks/${taskId}`,
                headers: { 'User-Agent': USER_AGENT },
                json: true,
              },
            );

            const status = responseData.status as string;

            // Terminal states: backend uses 'succeeded' since v2, older builds
            // returned 'completed'. Accept both so the loop never hangs.
            if (status === 'succeeded' || status === 'completed' || status === 'failed') {
              break;
            }

            // 检查超时
            if (timeout > 0 && Date.now() - startTime > timeoutMs) {
              throw new NodeApiError(this.getNode(), {
                message: `Task did not complete within ${timeout} seconds`,
                description: `Current status: ${status}`,
              });
            }

            // 等待后重试
            await sleep(pollingInterval * 1000);
          }
        } else if (operation === 'listTasks') {
          // 获取任务列表
          const filters = this.getNodeParameter('filters', i, {}) as {
            status?: string;
            limit?: number;
            offset?: number;
          };

          const queryParams: Record<string, string | number> = {};
          if (filters.status) queryParams.status = filters.status;
          if (filters.limit) queryParams.limit = filters.limit;
          if (filters.offset) queryParams.offset = filters.offset;

          responseData = await this.helpers.httpRequestWithAuthentication.call(
            this,
            'ffhubApi',
            {
              method: 'GET' as IHttpRequestMethods,
              url: `${baseUrl}/tasks`,
              qs: queryParams,
              headers: { 'User-Agent': USER_AGENT },
              json: true,
            },
          );
        }

        returnData.push({ json: responseData, pairedItem: { item: i } });
      } catch (error) {
        if (this.continueOnFail()) {
          returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
          continue;
        }
        throw error instanceof NodeApiError || error instanceof NodeOperationError
          ? error
          : new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
      }
    }

    return [returnData];
  }
}
