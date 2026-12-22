const filas = new Map<string, Promise<unknown>>();

/** Executa as tarefas de mesmo nome uma de cada vez, na ordem de chegada (no processo inteiro). */
export async function naFila<T>(nome: string, tarefa: () => Promise<T>): Promise<T> {
    const anterior = filas.get(nome) ?? Promise.resolve();
    const atual = anterior.catch(() => undefined).then(tarefa);
    filas.set(nome, atual);
    try {
        return await atual;
    } finally {
        if (filas.get(nome) === atual) filas.delete(nome);
    }
}
